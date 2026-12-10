// Licensed to the Apache Software Foundation (ASF) under one or more
// contributor license agreements.  See the NOTICE file distributed with
// this work for additional information regarding copyright ownership.
// The ASF licenses this file to You under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with
// the License.  You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/apache/hertzbeat/browser-target-proxy/practice"
	"github.com/sirupsen/logrus"
	"github.com/stripe/goproxy"
	"github.com/stripe/smokescreen/pkg/smokescreen"
	"github.com/stripe/smokescreen/pkg/smokescreen/conntrack"
	"github.com/stripe/smokescreen/pkg/smokescreen/metrics"
)

type requestAuthority struct {
	epoch             *epoch
	origin            string
	transport         string
	connect           bool
	matchedGrants     []Grant
	originalHost      string
	verifiedAddresses []string
	endpoint          atomic.Value
	established       atomic.Bool
}
type authorityKey struct{}
type clientConnectionKey struct{}

const pendingResetProtocol = "ack-reset-cutover-v1"

// The practice site exists only inside this proxy. Its private pin identifies the
// document during normal grant/replay checks; the host never opens a network socket.
const practiceOrigin = "http://" + practice.Host + ":80"
const practicePin = "fd81:6df5:93ca::1"

// Allow a bounded DoH exchange plus local resolver overhead, within the epoch deadline.
const targetDNSBudget = 4750 * time.Millisecond

type pendingResetRequest struct {
	Phase      string `json:"phase"`
	Generation string `json:"generation"`
}

type pendingResetReceipt struct {
	Protocol   string `json:"protocol"`
	Phase      string `json:"phase"`
	Generation string `json:"generation"`
	Revision   string `json:"revision"`
}

func decodePendingReset(raw json.RawMessage) (*pendingResetRequest, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || len(fields) != 2 || fields["phase"] == nil || fields["generation"] == nil {
		return nil, errDenied
	}
	var value *pendingResetRequest
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&value) != nil || value == nil || decoder.Decode(&struct{}{}) != io.EOF ||
		(value.Phase != "ARM" && value.Phase != "CUTOVER") || value.Generation == "" {
		return nil, errDenied
	}
	return value, nil
}

type PendingTarget struct {
	IntentID              string   `json:"intentId"`
	Origin                string   `json:"origin"`
	Kind                  string   `json:"kind"`
	Navigation            *string  `json:"navigation"`
	ResourceType          *string  `json:"resourceType"`
	Addresses             []string `json:"addresses"`
	Port                  int      `json:"port"`
	AddressSetFingerprint string   `json:"addressSetFingerprint"`
	Eligibility           string   `json:"eligibility"`
	Reason                string   `json:"reason"`
	Private               bool     `json:"private"`
	ObservedAt            int64    `json:"observedAt"`
	ExpiresAt             int64    `json:"expiresAt"`
	Generation            string   `json:"generation"`
	transport             string
}

type epoch struct {
	policy          Policy
	generation      string
	resolver        *net.Resolver
	proxy           *goproxy.ProxyHttpServer
	ctx             context.Context
	cancel          context.CancelFunc
	engine          *engine
	dials           sync.WaitGroup
	pendingResetAck *pendingResetReceipt
}

type engine struct {
	mu               sync.Mutex
	closed           bool
	current          *epoch
	connections      map[*trackedConn]*epoch
	pending          []PendingTarget
	local            []string
	tracker          *conntrack.Tracker
	dial             func(context.Context, string, string) (net.Conn, error)
	lookup           func(context.Context, string, *net.Resolver) ([]net.IP, error)
	networkSignature string
	onFailure        func()
	pendingReset     *epoch
}

func newEngine() (*engine, error) {
	local, signature, err := networkRealmSignature()
	if err != nil {
		return nil, err
	}
	logger := logrus.New()
	logger.SetOutput(io.Discard)
	var shuttingDown atomic.Value
	shuttingDown.Store(false)
	return &engine{connections: map[*trackedConn]*epoch{}, local: local, networkSignature: signature,
		tracker: conntrack.NewTracker(30*time.Second, metrics.NewNoOpMetricsClient(), logger, shuttingDown, nil),
		dial:    (&net.Dialer{}).DialContext,
		lookup: func(ctx context.Context, host string, resolver *net.Resolver) ([]net.IP, error) {
			return resolver.LookupIP(ctx, "ip", host)
		}}, nil
}

func (engine *engine) apply(policy Policy, resolverAddress, expected string, revokeOrigins ...string) (*epoch, error) {
	return engine.applyPendingReset(policy, resolverAddress, expected, nil, revokeOrigins...)
}

func (engine *engine) applyPendingReset(policy Policy, resolverAddress, expected string, lifecycle *pendingResetRequest, revokeOrigins ...string) (*epoch, error) {
	if len(revokeOrigins) > 64 {
		return nil, errDenied
	}
	revokedAuthorities := map[string]bool{}
	for _, raw := range revokeOrigins {
		origin, authority, err := canonicalOrigin(raw)
		if err != nil || origin != raw {
			return nil, errDenied
		}
		revokedAuthorities[authority.String()] = true
	}
	if !engine.realmValid() {
		return nil, errDenied
	}
	encoded, err := json.Marshal(policy)
	if err != nil || len(encoded) > 96000 {
		return nil, errDenied
	}
	var immutable Policy
	if json.Unmarshal(encoded, &immutable) != nil {
		return nil, errDenied
	}
	policy = immutable
	if err := policy.validate(engine.local); err != nil {
		return nil, err
	}
	host, port, err := net.SplitHostPort(resolverAddress)
	if err != nil || host != "127.0.0.1" {
		return nil, errDenied
	}
	if number, parseErr := strconv.Atoi(port); parseErr != nil || number < 1 || number > 65535 {
		return nil, errDenied
	}
	ctx, cancel := context.WithDeadline(context.Background(), time.UnixMilli(policy.Binding.ExpiresAt))
	next := &epoch{policy: policy, generation: newID(), ctx: ctx, cancel: cancel, engine: engine}
	next.resolver = &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "udp", resolverAddress)
	}}
	config := smokescreen.NewConfig()
	config.Log.SetOutput(io.Discard)
	config.Resolver = next
	config.ConnectTimeout, config.DNSTimeout, config.IdleTimeout = 3*time.Second, targetDNSBudget, 30*time.Second
	config.ConnTracker = engine.tracker
	for _, address := range engine.local {
		config.LocalIPs = append(config.LocalIPs, net.ParseIP(address))
	}
	for _, grant := range policy.Grants {
		_, authority, _ := canonicalOrigin(grant.Origin)
		for _, raw := range grant.Addresses {
			address := netip.MustParseAddr(raw)
			if address.IsPrivate() {
				config.AllowRanges = append(config.AllowRanges, smokescreen.RuleRange{Net: net.IPNet{IP: net.ParseIP(raw), Mask: net.CIDRMask(address.BitLen(), address.BitLen())}, Port: authority.Port})
			}
		}
	}
	config.ProxyDialTimeout = next.dial
	config.PostDecisionRequestHandler = func(request *http.Request) error {
		authority, ok := request.Context().Value(authorityKey{}).(*requestAuthority)
		if !ok || authority.epoch != next {
			return errDenied
		}
		request.Host = authority.originalHost
		return nil
	}
	next.proxy = smokescreen.BuildProxy(config)
	isolateHTTPDialContexts(next.proxy)
	next.proxy.Logger = log.New(io.Discard, "", 0)
	next.proxy.Tr.DisableKeepAlives = true
	next.proxy.Tr.Proxy = nil
	next.proxy.ConnectDial = nil
	engine.mu.Lock()
	previous := engine.current
	valid := !engine.closed && previous == nil && expected == "0" && policy.Binding.Revision == "0"
	if previous != nil {
		oldRevision, _ := revision(previous.policy.Binding.Revision)
		newRevision, _ := revision(policy.Binding.Revision)
		valid = expected == previous.policy.Binding.Revision && newRevision == oldRevision+1 &&
			previous.policy.Binding.sameOwner(policy.Binding) && policy.Binding.ExpiresAt <= previous.policy.Binding.ExpiresAt
		for _, protected := range previous.policy.ProtectedAddresses {
			valid = valid && slices.Contains(policy.ProtectedAddresses, protected)
		}
	}
	if lifecycle != nil {
		valid = valid && previous != nil && previous.ctx.Err() == nil &&
			lifecycle.Generation == previous.generation &&
			slices.Equal(policy.ProtectedAddresses, previous.policy.ProtectedAddresses) && bytes.Equal(policy.DNS, previous.policy.DNS)
		if lifecycle.Phase == "ARM" {
			valid = valid && previous.policy.Binding.Revision != "0" && len(policy.Grants) == 0
		} else {
			valid = valid && lifecycle.Phase == "CUTOVER" && engine.pendingReset == previous && len(previous.policy.Grants) == 0
		}
	}
	if !valid {
		engine.mu.Unlock()
		cancel()
		next.proxy.Tr.CloseIdleConnections()
		return nil, errDenied
	}
	// Preauthority failures belong to startup, not the first authorized execution.
	startupCutover := lifecycle == nil && previous != nil && previous.policy.Binding.Revision == "0" && len(previous.policy.Grants) == 0
	resetCutover := lifecycle != nil && lifecycle.Phase == "CUTOVER"
	// Only the acknowledged reset epoch can retire its interval, atomically with publication.
	engine.pendingReset = nil
	engine.current = next
	pending := []PendingTarget{}
	if !startupCutover && !resetCutover {
		for _, target := range engine.pending {
			if !next.pendingAuthorized(target) && target.ExpiresAt > time.Now().UnixMilli() {
				target.Generation = next.generation
				pending = append(pending, target)
			}
		}
	}
	engine.pending = pending
	connections := []*trackedConn{}
	if previous != nil {
		previous.cancel()
		for connection, owner := range engine.connections {
			if owner == previous {
				newGrant := next.requestGrant(connection.authority)
				endpoint, endpointErr := netip.ParseAddrPort(connection.authority.endpoint.Load().(string))
				if !revokedAuthorities[connection.authority.transport] && connection.authority.established.Load() && endpointErr == nil && newGrant != nil && slices.Contains(newGrant.Addresses, endpoint.Addr().Unmap().String()) {
					connection.owner.Store(next)
					engine.connections[connection] = next
				} else {
					connections = append(connections, connection)
				}
			}
		}
	}

	engine.mu.Unlock()
	for _, connection := range connections {
		_ = connection.Close()
	}
	if previous != nil {
		previous.proxy.Tr.CloseIdleConnections()
		settled := make(chan struct{})
		go func() { previous.dials.Wait(); close(settled) }()
		select {
		case <-settled:
		case <-time.After(250 * time.Millisecond):
			engine.close()
			return nil, errors.New("TARGET_REVOKE_UNCONFIRMED")
		}
	}
	if lifecycle != nil {
		if !engine.realmValid() {
			return nil, errDenied
		}
		engine.mu.Lock()
		valid = !engine.closed && engine.current == next && next.ctx.Err() == nil && next.policy.Binding.ExpiresAt > time.Now().UnixMilli()
		if valid {
			phase, generation, revision := "CONSUMED", previous.generation, previous.policy.Binding.Revision
			if lifecycle.Phase == "ARM" {
				engine.pendingReset = next
				phase, generation, revision = "ARMED", next.generation, next.policy.Binding.Revision
			}
			next.pendingResetAck = &pendingResetReceipt{Protocol: pendingResetProtocol, Phase: phase, Generation: generation, Revision: revision}
		}
		engine.mu.Unlock()
		if !valid {
			engine.close()
			return nil, errDenied
		}
	}
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-next.ctx.Done():
				engine.retire(next)
				return
			case <-ticker.C:
				if !engine.realmValid() {
					return
				}
			}
		}
	}()
	return next, nil
}

func cloneHTTPProxyContext(original *goproxy.ProxyCtx) (*goproxy.ProxyCtx, error) {
	if original == nil || original.Req == nil || original.Req.Method == http.MethodConnect {
		return nil, errDenied
	}
	smoke, ok := original.UserData.(*smokescreen.SmokescreenContext)
	if !ok || smoke == nil || smoke.Decision == nil || smoke.Logger == nil || smoke.ProxyType != "http" || smoke.Decision.MitmConfig != nil {
		return nil, errDenied
	}
	copy := *original
	contextCopy := *smoke
	decision := *smoke.Decision
	if decision.ResolvedAddr != nil {
		address := *decision.ResolvedAddr
		address.IP = slices.Clone(address.IP)
		decision.ResolvedAddr = &address
	}
	contextCopy.Decision = &decision
	contextCopy.Logger = smoke.Logger.Dup()
	copy.UserData = &contextCopy
	return &copy, nil
}

func isolateHTTPDialContexts(proxy *goproxy.ProxyHttpServer) {
	dial := proxy.Tr.DialContext
	proxy.Tr.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		original, ok := ctx.Value(goproxy.ProxyContextKey).(*goproxy.ProxyCtx)
		if ok && original != nil && original.Req != nil && original.Req.Method == http.MethodConnect {
			return dial(ctx, network, address)
		}
		copy, err := cloneHTTPProxyContext(original)
		if err != nil {
			return nil, err
		}
		return dial(context.WithValue(ctx, goproxy.ProxyContextKey, copy), network, address)
	}
	proxy.OnRequest().DoFunc(func(request *http.Request, original *goproxy.ProxyCtx) (*http.Request, *http.Response) {
		// Capture before Transport starts; its dial goroutines must not read mutable response state.
		seed, err := cloneHTTPProxyContext(original)
		if err != nil || original.RoundTripper == nil {
			original.Error = errDenied
			return request, goproxy.NewResponse(request, goproxy.ContentTypeText, http.StatusInternalServerError, "TARGET_UNAVAILABLE\n")
		}
		roundTrip := original.RoundTripper
		original.RoundTripper = goproxy.RoundTripperFunc(func(request *http.Request, _ *goproxy.ProxyCtx) (*http.Response, error) {
			return roundTrip.RoundTrip(request, seed)
		})
		return request, nil
	})
}

func (engine *engine) retire(owner *epoch) {
	engine.mu.Lock()
	connections := []*trackedConn{}
	for connection, current := range engine.connections {
		if current == owner {
			connections = append(connections, connection)
		}
	}
	engine.mu.Unlock()
	for _, connection := range connections {
		_ = connection.Close()
	}
	owner.proxy.Tr.CloseIdleConnections()
}

func (engine *engine) close() {
	engine.mu.Lock()
	engine.closed = true
	owner := engine.current
	engine.current = nil
	engine.pendingReset = nil
	engine.mu.Unlock()
	if owner != nil {
		owner.cancel()
		engine.retire(owner)
	}
}

func (engine *engine) releaseClient(connection net.Conn) {
	engine.mu.Lock()
	defer engine.mu.Unlock()
	for tracked := range engine.connections {
		if tracked.Conn == connection {
			delete(engine.connections, tracked)
		}
	}
}

func (owner *epoch) active() bool {
	owner.engine.mu.Lock()
	defer owner.engine.mu.Unlock()
	return owner.engine.current == owner && owner.ctx.Err() == nil
}

func (owner *epoch) grant(origin string) *Grant {
	for index := range owner.policy.Grants {
		if owner.policy.Grants[index].Origin == origin {
			return &owner.policy.Grants[index]
		}
	}
	return nil
}

func (owner *epoch) authorityGrants(transport string) []Grant {
	matched := []Grant{}
	for _, grant := range owner.policy.Grants {
		_, authority, _ := canonicalOrigin(grant.Origin)
		if authority.String() == transport {
			matched = append(matched, grant)
		}
	}
	slices.SortFunc(matched, func(a, b Grant) int { return strings.Compare(a.Origin, b.Origin) })
	return matched
}

func sameAuthorityGrants(a, b []Grant) bool {
	return slices.EqualFunc(a, b, func(a, b Grant) bool {
		return a.Origin == b.Origin && a.Private == b.Private && slices.Equal(a.Addresses, b.Addresses)
	})
}

func consistentAuthorityGrant(grants []Grant) *Grant {
	if len(grants) == 0 {
		return nil
	}
	for _, grant := range grants[1:] {
		if grant.Private != grants[0].Private || !slices.Equal(grant.Addresses, grants[0].Addresses) {
			return nil
		}
	}
	return &grants[0]
}

func (owner *epoch) requestGrant(authority *requestAuthority) *Grant {
	matched := owner.authorityGrants(authority.transport)
	if !sameAuthorityGrants(authority.matchedGrants, matched) {
		return nil
	}
	if authority.connect {
		return consistentAuthorityGrant(matched)
	}
	return owner.grant(authority.origin)
}

func (owner *epoch) pendingAuthorized(target PendingTarget) bool {
	if target.Eligibility != "APPROVABLE" || len(target.Addresses) == 0 || addressFingerprint(target.Addresses) != target.AddressSetFingerprint {
		return false
	}
	if target.transport == "" {
		grant := owner.grant(target.Origin)
		if grant == nil || grant.Private != target.Private {
			return false
		}
		for _, address := range target.Addresses {
			if !slices.Contains(grant.Addresses, address) {
				return false
			}
		}
		return true
	}
	_, authority, err := canonicalOrigin(target.Origin)
	grant := consistentAuthorityGrant(owner.authorityGrants(target.transport))
	// This consumes only a failed transport snapshot, never a new logical permission.
	return err == nil && authority.String() == target.transport &&
		grant != nil && grant.Private == target.Private && slices.Equal(grant.Addresses, target.Addresses)
}

func (owner *epoch) addresses(ctx context.Context, host string) ([]string, error) {
	if !owner.active() {
		return nil, errDenied
	}
	if host == practice.Host {
		return []string{practicePin}, nil
	}
	if address, err := netip.ParseAddr(host); err == nil {
		return []string{address.Unmap().String()}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, targetDNSBudget)
	defer cancel()
	stop := context.AfterFunc(owner.ctx, cancel)
	defer stop()
	ips, err := owner.engine.lookup(ctx, host, owner.resolver)
	if err != nil || len(ips) == 0 || len(ips) > 32 || !owner.active() {
		return nil, errors.New("TARGET_DNS_UNRESOLVED")
	}
	values := make([]string, 0, len(ips))
	for _, ip := range ips {
		values = append(values, ip.String())
	}
	return canonicalAddresses(values)
}

func (owner *epoch) inspect(origin string) PendingTarget {
	_, authority, _ := canonicalOrigin(origin)
	addresses, err := owner.addresses(owner.ctx, authority.Host)
	eligibility, reason := "APPROVABLE", "TARGET_APPROVAL_REQUIRED"
	private := false
	if err != nil {
		eligibility, reason = "UNRESOLVED", "TARGET_DNS_UNRESOLVED"
		addresses = []string{}
	}
	for _, raw := range addresses {
		private = private || netip.MustParseAddr(raw).IsPrivate()
		if hardDenied(netip.MustParseAddr(raw), append(slices.Clone(owner.policy.ProtectedAddresses), owner.engine.local...)) {
			eligibility, reason = "HARD_DENY", "TARGET_PROTECTED"
		}
	}
	if authority.Host == practice.Host && origin != practiceOrigin {
		eligibility, reason = "HARD_DENY", "TARGET_PROTECTED"
	}
	now := time.Now().UnixMilli()
	return PendingTarget{IntentID: newID(), Origin: origin, Kind: "PRIVATE_RESOURCE", Addresses: addresses, Port: authority.Port, Private: private,
		AddressSetFingerprint: addressFingerprint(addresses), Eligibility: eligibility, Reason: reason, ObservedAt: now,
		ExpiresAt: min(owner.policy.Binding.ExpiresAt, now+120000), Generation: owner.generation}
}

func (owner *epoch) record(target PendingTarget) {
	owner.engine.mu.Lock()
	defer owner.engine.mu.Unlock()
	now := time.Now().UnixMilli()
	if owner.engine.current != owner || target.ExpiresAt <= now {
		return
	}
	owner.engine.pending = slices.DeleteFunc(owner.engine.pending, func(previous PendingTarget) bool {
		return previous.ExpiresAt <= now
	})
	for _, previous := range owner.engine.pending {
		if previous.transport == target.transport && previous.Origin == target.Origin && previous.AddressSetFingerprint == target.AddressSetFingerprint && previous.Reason == target.Reason {
			return
		}
	}
	if len(owner.engine.pending) >= 32 {
		return
	}
	owner.engine.pending = append(owner.engine.pending, target)
}

func (owner *epoch) LookupPort(_ context.Context, network, service string) (int, error) {
	port, err := strconv.Atoi(service)
	if network != "tcp" || err != nil || port < 1 || port > 65535 {
		return 0, errDenied
	}
	return port, nil
}

func (owner *epoch) LookupIP(ctx context.Context, _, host string) ([]net.IP, error) {
	addresses, err := owner.addresses(ctx, host)
	if err != nil {
		return nil, err
	}
	for _, raw := range addresses {
		address := netip.MustParseAddr(raw)
		if hardDenied(address, append(slices.Clone(owner.policy.ProtectedAddresses), owner.engine.local...)) {
			return nil, errDenied
		}
		approved := false
		for _, grant := range owner.policy.Grants {
			_, authority, _ := canonicalOrigin(grant.Origin)
			approved = approved || authority.Host == host && slices.Contains(grant.Addresses, raw)
		}
		if !approved {
			return nil, errDenied
		}
	}
	result := make([]net.IP, 0, len(addresses))
	for _, address := range addresses {
		result = append(result, net.ParseIP(address))
	}
	return result, nil
}

func (owner *epoch) dial(ctx context.Context, network, address string, timeout time.Duration) (net.Conn, error) {
	if !owner.engine.realmValid() {
		return nil, errDenied
	}
	proxyContext, ok := ctx.Value(goproxy.ProxyContextKey).(*goproxy.ProxyCtx)
	if !ok || proxyContext.Req == nil {
		return nil, errDenied
	}
	authority, ok := proxyContext.Req.Context().Value(authorityKey{}).(*requestAuthority)
	if !ok || authority.epoch != owner || !owner.active() {
		return nil, errDenied
	}
	request := *proxyContext.Req
	parsedURL := *request.URL
	request.URL = &parsedURL
	// goproxy sets the CONNECT URL scheme while checking its optional upstream route.
	if request.Method == http.MethodConnect && request.URL.Scheme == "https" {
		request.URL.Scheme = ""
	}
	origin, err := requestOrigin(&request)
	if err != nil || origin != authority.origin {
		return nil, errDenied
	}
	endpoint, err := netip.ParseAddrPort(address)
	grant := owner.requestGrant(authority)
	_, destination, _ := canonicalOrigin(origin)
	if err != nil || destination.Host == practice.Host || network != "tcp" || grant == nil || int(endpoint.Port()) != destination.Port ||
		!slices.Contains(authority.verifiedAddresses, endpoint.Addr().Unmap().String()) ||
		!slices.Contains(grant.Addresses, endpoint.Addr().Unmap().String()) || hardDenied(endpoint.Addr(), append(slices.Clone(owner.policy.ProtectedAddresses), owner.engine.local...)) {
		return nil, errDenied
	}
	dialContext, cancel := context.WithTimeout(proxyContext.Req.Context(), timeout)
	defer cancel()
	stop := context.AfterFunc(owner.ctx, cancel)
	defer stop()
	owner.engine.mu.Lock()
	if owner.engine.current != owner || owner.ctx.Err() != nil {
		owner.engine.mu.Unlock()
		return nil, errDenied
	}
	owner.dials.Add(1)
	owner.engine.mu.Unlock()
	defer owner.dials.Done()
	addresses := []string{endpoint.Addr().Unmap().String()}
	for _, address := range authority.verifiedAddresses {
		if address != addresses[0] {
			addresses = append(addresses, address)
		}
	}
	var firstError error
	for _, address := range addresses {
		if err := dialContext.Err(); err != nil {
			return nil, err
		}
		if !owner.engine.realmValid() {
			return nil, errDenied
		}
		candidate, err := netip.ParseAddr(address)
		grant := owner.requestGrant(authority)
		if err != nil || grant == nil || !slices.Contains(grant.Addresses, address) ||
			hardDenied(candidate, append(slices.Clone(owner.policy.ProtectedAddresses), owner.engine.local...)) {
			return nil, errDenied
		}
		owner.engine.mu.Lock()
		current := owner.engine.current == owner && owner.ctx.Err() == nil && dialContext.Err() == nil
		owner.engine.mu.Unlock()
		if !current {
			return nil, errDenied
		}
		numeric := netip.AddrPortFrom(candidate, endpoint.Port())
		connection, err := owner.engine.dial(dialContext, "tcp", numeric.String())
		if err != nil {
			if connection != nil {
				_ = connection.Close()
			}
			if firstError == nil {
				firstError = err
			}
			continue
		}
		if connection == nil {
			return nil, errDenied
		}
		if err := dialContext.Err(); err != nil {
			_ = connection.Close()
			return nil, err
		}
		if !owner.engine.realmValid() {
			_ = connection.Close()
			return nil, errDenied
		}
		authority.endpoint.Store(numeric.String())
		return owner.track(connection, authority, true)
	}
	return nil, firstError
}

func (owner *epoch) track(connection net.Conn, authority *requestAuthority, established bool) (net.Conn, error) {
	owner.engine.mu.Lock()
	defer owner.engine.mu.Unlock()
	if owner.engine.current != owner || owner.ctx.Err() != nil {
		_ = connection.Close()
		return nil, errDenied
	}
	tracked := &trackedConn{Conn: connection, authority: authority, engine: owner.engine}
	tracked.owner.Store(owner)
	if established {
		authority.established.Store(true)
	}
	owner.engine.connections[tracked] = owner
	return tracked, nil
}

type trackedConn struct {
	net.Conn
	owner      atomic.Pointer[epoch]
	authority  *requestAuthority
	engine     *engine
	once       sync.Once
	closeError error
}

func (connection *trackedConn) Close() error {
	connection.once.Do(func() {
		connection.closeError = connection.Conn.Close()
		connection.engine.mu.Lock()
		delete(connection.engine.connections, connection)
		connection.engine.mu.Unlock()
	})
	return connection.closeError
}
func (connection *trackedConn) Read(buffer []byte) (int, error) {
	if !connection.owner.Load().active() {
		return 0, net.ErrClosed
	}
	return connection.Conn.Read(buffer)
}
func (connection *trackedConn) Write(buffer []byte) (int, error) {
	if !connection.owner.Load().active() {
		return 0, net.ErrClosed
	}
	return connection.Conn.Write(buffer)
}

type tunnelWriter struct {
	http.ResponseWriter
	owner     *epoch
	authority *requestAuthority
	client    *trackedConn
}

func (writer tunnelWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	connection, buffer, err := writer.ResponseWriter.(http.Hijacker).Hijack()
	if err != nil {
		return nil, nil, err
	}
	if writer.client != nil {
		return writer.client, buffer, nil
	}
	tracked, err := writer.owner.track(connection, writer.authority, false)
	return tracked, buffer, err
}

func (engine *engine) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	writer.Header().Set("X-HertzBeat-Target-Protocol", protocol)
	engine.mu.Lock()
	owner := engine.current
	engine.mu.Unlock()
	if owner == nil || !owner.active() || request.ProtoMajor != 1 {
		http.Error(writer, "TARGET_UNAVAILABLE", 403)
		return
	}
	origin, err := requestOrigin(request)
	if err != nil {
		http.Error(writer, "TARGET_AUTHORITY_INVALID", 403)
		return
	}
	observed := owner.inspect(origin)
	_, destination, _ := canonicalOrigin(origin)
	transport := destination.String()
	matched := owner.authorityGrants(transport)
	grant := owner.grant(origin)
	if request.Method == http.MethodConnect {
		// CONNECT proves only host:port; different logical pin sets cannot be combined.
		grant = consistentAuthorityGrant(matched)
		observed.transport = transport
	}
	approved := grant != nil
	if grant != nil {
		for _, address := range observed.Addresses {
			approved = approved && slices.Contains(grant.Addresses, address)
		}
	}
	if !approved || observed.Eligibility != "APPROVABLE" {
		if grant != nil && observed.Eligibility == "APPROVABLE" {
			observed.Reason = "TARGET_ADDRESS_CHANGED"
		}
		owner.record(observed)
		http.Error(writer, observed.Reason, 403)
		return
	}
	authority := &requestAuthority{epoch: owner, origin: origin, transport: transport, connect: request.Method == http.MethodConnect,
		matchedGrants: matched, originalHost: request.Host,
		verifiedAddresses: slices.Clone(observed.Addresses)}
	authority.endpoint.Store("")
	request = request.Clone(context.WithValue(request.Context(), authorityKey{}, authority))
	if request.Method != http.MethodConnect {
		// Stock classification needs an explicit port for bracketed IPv6; forwarding retains the original Host.
		_, destination, _ := canonicalOrigin(origin)
		request.Host = destination.String()
	}
	var client *trackedConn
	if connection, ok := request.Context().Value(clientConnectionKey{}).(net.Conn); ok {
		tracked, err := owner.track(connection, authority, false)
		if err != nil {
			return
		}
		client = tracked.(*trackedConn)
	}
	if origin == practiceOrigin {
		if !engine.realmValid() || !owner.active() {
			http.Error(writer, "TARGET_UNAVAILABLE", http.StatusForbidden)
			return
		}
		practice.Serve(writer, request)
		return
	}
	if request.Method == http.MethodConnect {
		defer func() {
			if client != nil && !authority.established.Load() {
				_ = client.Close()
			}
		}()
		owner.proxy.ServeHTTP(tunnelWriter{writer, owner, authority, client}, request)
		return
	}
	// A write deadline alone only fails on the next write. Cancel the ordinary
	// HTTP upstream as well so a trickling or stalled resource cannot outlive
	// the response budget. CONNECT keeps its existing tunnel lifecycle.
	ctx, cancel := context.WithTimeout(request.Context(), httpResponseBudget)
	defer cancel()
	owner.proxy.ServeHTTP(writer, request.WithContext(ctx))
}
