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
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/stripe/smokescreen/pkg/smokescreen/hostport"
)

const protocol = "managed-target-v1"

var errDenied = errors.New("TARGET_DENIED")

type Binding struct {
	Principal        string `json:"principal"`
	Workspace        string `json:"workspace"`
	RootFlowID       string `json:"rootFlowId"`
	TargetID         string `json:"targetId"`
	CollectorZone    string `json:"collectorZone"`
	BrowserSessionID string `json:"browserSessionId"`
	Revision         string `json:"revision"`
	ExpiresAt        int64  `json:"expiresAt"`
}

type Grant struct {
	Origin    string   `json:"origin"`
	Addresses []string `json:"addresses"`
	Private   bool     `json:"private"`
}

type Policy struct {
	Protocol           string          `json:"protocol"`
	Binding            Binding         `json:"binding"`
	Grants             []Grant         `json:"grants"`
	ProtectedAddresses []string        `json:"protectedAddresses"`
	DNS                json.RawMessage `json:"dns"`
}

func (binding Binding) sameOwner(other Binding) bool {
	binding.Revision, other.Revision = "", ""
	binding.ExpiresAt, other.ExpiresAt = 0, 0
	return binding == other
}

func revision(value string) (uint64, error) {
	number, err := strconv.ParseUint(value, 10, 64)
	if err != nil || strconv.FormatUint(number, 10) != value {
		return 0, errDenied
	}
	return number, nil
}

func (policy Policy) validate(local []string) error {
	if policy.Protocol != protocol || len(policy.Grants) > 64 || len(policy.ProtectedAddresses) > 256 {
		return errDenied
	}
	for index, value := range []string{policy.Binding.Principal, policy.Binding.Workspace, policy.Binding.RootFlowID,
		policy.Binding.TargetID, policy.Binding.CollectorZone, policy.Binding.BrowserSessionID} {
		limit := 200
		if index < 2 {
			limit = 256
		}
		// An empty workspace is the authenticated global partition.
		if len(value) == 0 && index != 1 || len(utf16.Encode([]rune(value))) > limit || strings.ContainsAny(value, "\r\n\x00") {
			return errDenied
		}
	}
	if _, err := revision(policy.Binding.Revision); err != nil {
		return err
	}
	if policy.Binding.ExpiresAt <= time.Now().UnixMilli() || policy.Binding.ExpiresAt > time.Now().Add(time.Hour).UnixMilli() {
		return errDenied
	}
	for _, raw := range policy.ProtectedAddresses {
		address, err := netip.ParseAddr(raw)
		if err != nil || address.Unmap().String() != raw {
			return errDenied
		}
	}
	origins := map[string]bool{}
	for _, grant := range policy.Grants {
		canonical, _, err := canonicalOrigin(grant.Origin)
		if err != nil || canonical != grant.Origin || origins[canonical] || len(grant.Addresses) == 0 || len(grant.Addresses) > 32 {
			return errDenied
		}
		origins[canonical] = true
		addresses, err := canonicalAddresses(grant.Addresses)
		if err != nil || !slices.Equal(addresses, grant.Addresses) {
			return errDenied
		}
		private := false
		for _, raw := range addresses {
			address := netip.MustParseAddr(raw)
			if hardDenied(address, append(slices.Clone(policy.ProtectedAddresses), local...)) {
				return errDenied
			}
			private = private || address.IsPrivate()
		}
		if private != grant.Private {
			return errDenied
		}
		if private && len(policy.ProtectedAddresses) == 0 {
			return errDenied
		}
	}
	return nil
}

func canonicalOrigin(raw string) (string, hostport.HostPort, error) {
	parsed, err := url.Parse(raw)
	if err != nil || len(raw) > 512 || parsed.User != nil || parsed.Opaque != "" || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.Path != "" {
		return "", hostport.HostPort{}, errDenied
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", hostport.HostPort{}, errDenied
	}
	host, err := targetAuthority(parsed.Host, parsed.Scheme, false)
	if err != nil || host.Host == "" || strings.Contains(host.Host, "%") {
		return "", host, errDenied
	}
	host.Host = strings.TrimSuffix(host.Host, ".")
	return parsed.Scheme + "://" + host.String(), host, nil
}

func targetAuthority(raw, scheme string, requirePort bool) (hostport.HostPort, error) {
	parsed, err := url.Parse(scheme + "://" + raw)
	if err != nil || parsed.Host != raw || parsed.User != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" || strings.HasSuffix(raw, ":") {
		return hostport.HostPort{}, errDenied
	}
	host := parsed.Hostname()
	if host == "" || strings.Contains(host, "%") {
		return hostport.HostPort{}, errDenied
	}
	if strings.HasPrefix(raw, "[") {
		address, parseErr := netip.ParseAddr(host)
		if parseErr != nil || !address.Is6() || address.Is4In6() {
			return hostport.HostPort{}, errDenied
		}
	} else if strings.Contains(host, ":") {
		return hostport.HostPort{}, errDenied
	}
	port := parsed.Port()
	if port == "" {
		if requirePort {
			return hostport.HostPort{}, errDenied
		}
		if scheme == "https" {
			port = "443"
		} else {
			port = "80"
		}
	}
	authority, err := hostport.New(net.JoinHostPort(host, port), false)
	if err != nil || authority.Port < 1 {
		return hostport.HostPort{}, errDenied
	}
	return authority, nil
}

func requestOrigin(request *http.Request) (string, error) {
	for _, header := range []string{"X-Upstream-Https-Proxy", "Proxy-Authorization", "X-Smokescreen-Role"} {
		if len(request.Header.Values(header)) != 0 {
			return "", errDenied
		}
	}
	if request.Method == http.MethodConnect {
		if request.URL.Scheme != "" || request.URL.User != nil || request.URL.Path != "" || request.URL.RawQuery != "" || request.URL.Fragment != "" || request.URL.Opaque != "" {
			return "", errDenied
		}
		authority, err := targetAuthority(request.Host, "https", true)
		if err != nil {
			return "", errDenied
		}
		for _, raw := range []string{request.URL.Host, request.RequestURI} {
			other, parseErr := targetAuthority(raw, "https", true)
			if parseErr != nil || other != authority {
				return "", errDenied
			}
		}
		origin, _, err := canonicalOrigin("https://" + authority.String())
		return origin, err
	}
	if !request.URL.IsAbs() || request.URL.Scheme != "http" || request.URL.User != nil || request.URL.Fragment != "" || request.URL.Opaque != "" {
		return "", errDenied
	}
	urlHost, err := targetAuthority(request.URL.Host, "http", false)
	if err != nil {
		return "", errDenied
	}
	headerHost, err := targetAuthority(request.Host, "http", false)
	if err != nil || urlHost != headerHost {
		return "", errDenied
	}
	origin, _, err := canonicalOrigin("http://" + urlHost.String())
	return origin, err
}

func canonicalAddresses(raw []string) ([]string, error) {
	result := make([]string, 0, len(raw))
	for _, value := range raw {
		address, err := netip.ParseAddr(value)
		if err != nil || address.Zone() != "" {
			return nil, errDenied
		}
		result = append(result, address.Unmap().String())
	}
	slices.Sort(result)
	return slices.Compact(result), nil
}

var forbiddenNetworks = []string{
	"0.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "192.0.0.0/24", "192.0.2.0/24",
	"192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
	"64:ff9b::/96", "64:ff9b:1::/48", "100::/64", "2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20", "5f00::/16", "fec0::/10",
}

func hardDenied(address netip.Addr, protected []string) bool {
	address = address.Unmap()
	if !address.IsGlobalUnicast() || address.IsLoopback() || address.IsLinkLocalUnicast() {
		return true
	}
	if slices.Contains(protected, address.String()) {
		return true
	}
	for _, raw := range forbiddenNetworks {
		if netip.MustParsePrefix(raw).Contains(address) {
			return true
		}
	}
	return false
}

func localAddresses() ([]string, error) {
	addresses, err := net.InterfaceAddrs()
	if err != nil {
		return nil, err
	}
	result := []string{}
	for _, raw := range addresses {
		prefix, parseErr := netip.ParsePrefix(raw.String())
		if parseErr != nil {
			return nil, parseErr
		}
		result = append(result, prefix.Addr().Unmap().String())
	}
	return canonicalAddresses(result)
}

func newID() string {
	var bytes [16]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		panic("random source unavailable")
	}
	bytes[6], bytes[8] = bytes[6]&15|64, bytes[8]&63|128
	raw := hex.EncodeToString(bytes[:])
	return raw[:8] + "-" + raw[8:12] + "-" + raw[12:16] + "-" + raw[16:20] + "-" + raw[20:]
}

func addressFingerprint(addresses []string) string {
	encoded, _ := json.Marshal(addresses)
	hash := sha256.Sum256(encoded)
	return hex.EncodeToString(hash[:])
}
