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
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"slices"
	"time"
)

//go:embed go.mod go.sum
var moduleFiles embed.FS

type command struct {
	ID               string          `json:"id"`
	Type             string          `json:"type"`
	Policy           *Policy         `json:"policy,omitempty"`
	ResolverAddress  string          `json:"resolverAddress,omitempty"`
	ExpectedRevision string          `json:"expectedRevision,omitempty"`
	Origin           string          `json:"origin,omitempty"`
	RevokeOrigins    []string        `json:"revokeOrigins,omitempty"`
	PendingReset     json.RawMessage `json:"pendingReset,omitempty"`
}

func inspectReply(owner *epoch, target PendingTarget) map[string]any {
	encoded, _ := json.Marshal(target)
	result := map[string]any{}
	_ = json.Unmarshal(encoded, &result)
	private := false
	classes := []string{}
	for _, raw := range target.Addresses {
		address := netip.MustParseAddr(raw)
		classification := "PUBLIC"
		if address.IsPrivate() {
			classification = "PRIVATE"
			private = true
		}
		if hardDenied(address, append(slices.Clone(owner.policy.ProtectedAddresses), owner.engine.local...)) {
			classification = "HARD_DENY"
		}
		classes = append(classes, classification)
	}
	result["private"], result["addressClasses"] = private, classes
	return result
}

func (engine *engine) execute(input command) map[string]any {
	response := map[string]any{"id": input.ID, "protocol": protocol}
	response["networkRealmSha256"] = engine.networkSignature
	if input.ID == "" || len(input.ID) > 64 {
		response["error"] = "TARGET_COMMAND_INVALID"
		return response
	}
	if input.Type == "apply" && input.Policy != nil {
		lifecycle, err := decodePendingReset(input.PendingReset)
		if err != nil {
			response["error"] = "TARGET_POLICY_REJECTED"
			return response
		}
		closedOrigins := append([]string{}, input.RevokeOrigins...)
		slices.Sort(closedOrigins)
		closedOrigins = slices.Compact(closedOrigins)
		owner, err := engine.applyPendingReset(*input.Policy, input.ResolverAddress, input.ExpectedRevision, lifecycle, closedOrigins...)
		if err != nil {
			response["error"] = "TARGET_POLICY_REJECTED"
			return response
		}
		encoded, _ := json.Marshal(owner.policy)
		digest := sha256.Sum256(encoded)
		response["applied"], response["binding"], response["revision"], response["generation"] = true, owner.policy.Binding, owner.policy.Binding.Revision, owner.generation
		response["authorityFingerprint"] = hex.EncodeToString(digest[:])
		response["closedOrigins"] = closedOrigins
		if owner.pendingResetAck != nil {
			response["pendingReset"] = *owner.pendingResetAck
		}
		return response
	}
	if len(input.PendingReset) != 0 {
		response["error"] = "TARGET_COMMAND_INVALID"
		return response
	}
	engine.mu.Lock()
	owner := engine.current
	engine.mu.Unlock()
	if owner == nil || !owner.active() {
		response["error"] = "TARGET_UNAVAILABLE"
		return response
	}
	switch input.Type {
	case "inspect":
		origin, _, err := canonicalOrigin(input.Origin)
		if err != nil || origin != input.Origin {
			response["error"] = "TARGET_AUTHORITY_INVALID"
			return response
		}
		response["target"] = inspectReply(owner, owner.inspect(origin))
	case "pending":
		engine.mu.Lock()
		values := []PendingTarget{}
		for _, target := range engine.pending {
			if target.ExpiresAt > time.Now().UnixMilli() {
				values = append(values, target)
			}
		}
		engine.mu.Unlock()
		response["targets"] = values
	default:
		response["error"] = "TARGET_COMMAND_INVALID"
	}
	return response
}

func main() {
	capabilities := flag.Bool("capabilities", false, "print native protocol capabilities")
	port := flag.Int("listen-port", 0, "private loopback listener port")
	parentSocket := flag.String("parent-socket", "", "macOS Unix socket for the owning parent process")
	browserStdio := flag.Bool("browser-stdio", false, "create a session-authenticated browser proxy with private standard pipes")
	controlFD := flag.Int("control-fd", 3, "inherited private duplex control descriptor")
	flag.Parse()
	if *capabilities {
		module, _ := moduleFiles.ReadFile("go.mod")
		lock, _ := moduleFiles.ReadFile("go.sum")
		digest := sha256.Sum256(append(append(module, '\n'), lock...))
		local, signature, err := networkRealmSignature()
		if err != nil {
			os.Exit(1)
		}
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"protocol": protocol, "profile": "target-bound-v1", "pendingResetProtocol": pendingResetProtocol, "moduleSha256": hex.EncodeToString(digest[:]), "protectedLocalAddresses": local, "networkRealmSha256": signature})
		return
	}
	tcpSelected, socketSelected := *port != 0, *parentSocket != ""
	if flag.NArg() != 0 || *port < 0 || *port > 65535 || *controlFD != 3 ||
		(*browserStdio && (tcpSelected || socketSelected)) || (!*browserStdio && tcpSelected == socketSelected) {
		os.Exit(1)
	}
	for _, name := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"} {
		_ = os.Unsetenv(name)
	}
	owner, err := newEngine()
	if err != nil {
		os.Exit(1)
	}
	defer owner.close()
	if *browserStdio {
		if err := serveBrowserProxy(owner); err != nil {
			os.Exit(1)
		}
		return
	}
	controlFile := os.NewFile(uintptr(*controlFD), "private-control")
	control, err := net.FileConn(controlFile)
	_ = controlFile.Close()
	if err != nil {
		os.Exit(1)
	}
	defer control.Close()
	var listener net.Listener
	if *parentSocket != "" {
		listener, err = listenParentSocket(*parentSocket)
	} else {
		listener, err = net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", *port))
	}
	if err != nil {
		os.Exit(1)
	}
	defer listener.Close()
	serveTargetProxy(owner, authorityListener{listener}, owner, control, control)
}

func serveTargetProxy(owner *engine, listener net.Listener, handler http.Handler, input io.ReadCloser, output io.Writer) {
	stop := func() { _ = input.Close() }
	owner.onFailure = stop
	server := newProxyHTTPServer(owner)
	server.Handler = handler
	defer server.Close()
	go func() {
		if err := server.Serve(listener); err != nil && err != http.ErrServerClosed {
			stop()
		}
	}()
	firstCommand := time.AfterFunc(2*time.Second, stop)
	defer firstCommand.Stop()
	reader := bufio.NewScanner(input)
	reader.Buffer(make([]byte, 4096), 98304)
	encoder := json.NewEncoder(output)
	for reader.Scan() {
		firstCommand.Stop()
		decoder := json.NewDecoder(bytes.NewReader(reader.Bytes()))
		decoder.DisallowUnknownFields()
		var input command
		if decoder.Decode(&input) != nil {
			return
		}
		if decoder.Decode(&struct{}{}) != io.EOF {
			return
		}
		response := owner.execute(input)
		if encoder.Encode(response) != nil {
			return
		}
	}
}

// HTTP resource downloads can legitimately exceed ten seconds even while making
// continuous progress. Keep a finite total budget; header, upload and idle limits
// stay independent, and target revocation/expiry still closes tracked sockets.
const httpResponseBudget = 120 * time.Second

func newProxyHTTPServer(owner *engine) *http.Server {
	server := &http.Server{Handler: owner, ReadHeaderTimeout: 2 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: httpResponseBudget, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16384}
	server.ConnContext = func(ctx context.Context, connection net.Conn) context.Context {
		return context.WithValue(ctx, clientConnectionKey{}, connection)
	}
	server.ConnState = func(connection net.Conn, state http.ConnState) {
		if state == http.StateClosed {
			owner.releaseClient(connection)
		}
	}
	server.SetKeepAlivesEnabled(false)
	return server
}
