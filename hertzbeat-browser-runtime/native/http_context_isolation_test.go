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
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/sirupsen/logrus"
	"github.com/stripe/goproxy"
	"github.com/stripe/smokescreen/pkg/smokescreen"
)

func TestHTTPContextCopiesOwnMutableDecisionAndLogger(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil)
	authority := &requestAuthority{origin: "http://service.example:8080", verifiedAddresses: []string{fallbackIPv4}}
	request = request.WithContext(context.WithValue(request.Context(), authorityKey{}, authority))
	smoke := &smokescreen.SmokescreenContext{ProxyType: "http", Logger: logrus.New().WithField("initial", true),
		Decision: &smokescreen.ACLDecision{OutboundHost: "service.example:8080", ResolvedAddr: &net.TCPAddr{IP: net.ParseIP(fallbackIPv4), Port: 8080}}}
	original := &goproxy.ProxyCtx{Req: request, UserData: smoke}
	seed, err := cloneHTTPProxyContext(original)
	if err != nil {
		t.Fatal(err)
	}
	first, _ := cloneHTTPProxyContext(seed)
	second, _ := cloneHTTPProxyContext(seed)
	firstSmoke, secondSmoke := first.UserData.(*smokescreen.SmokescreenContext), second.UserData.(*smokescreen.SmokescreenContext)
	seedSmoke := seed.UserData.(*smokescreen.SmokescreenContext)
	firstSmoke.Logger = firstSmoke.Logger.WithField("dial", true)
	smoke.Logger = smoke.Logger.WithField("response", true)
	firstSmoke.Decision.Reason = "synthetic-first"
	firstSmoke.Decision.ResolvedAddr.IP[0] ^= 1
	if first == second || firstSmoke == secondSmoke || firstSmoke.Decision == secondSmoke.Decision || firstSmoke.Logger == secondSmoke.Logger {
		t.Fatal("HTTP dial states share mutable ownership")
	}
	if seedSmoke.Decision.Reason != "" || secondSmoke.Decision.Reason != "" || secondSmoke.Decision.ResolvedAddr.IP.String() != fallbackIPv4 ||
		seedSmoke.Logger.Data["dial"] != nil || seedSmoke.Logger.Data["response"] != nil || secondSmoke.Logger.Data["response"] != nil {
		t.Fatal("response/dial mutations escaped their context")
	}
	if first.Req != request || first.Req.Context().Value(authorityKey{}) != authority {
		t.Fatal("HTTP isolation changed native request authority")
	}
}

func TestHTTPContextWrapperCopiesEachDialAndLeavesCONNECTOwnerIntact(t *testing.T) {
	proxy := goproxy.NewProxyHttpServer()
	var received []*goproxy.ProxyCtx
	proxy.Tr.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
		received = append(received, ctx.Value(goproxy.ProxyContextKey).(*goproxy.ProxyCtx))
		return nil, errDenied
	}
	isolateHTTPDialContexts(proxy)
	request := httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil)
	smoke := &smokescreen.SmokescreenContext{ProxyType: "http", Logger: logrus.New().WithField("initial", true), Decision: &smokescreen.ACLDecision{}}
	seed := &goproxy.ProxyCtx{Req: request, UserData: smoke}
	ctx := context.WithValue(context.Background(), goproxy.ProxyContextKey, seed)
	for range 2 {
		_, _ = proxy.Tr.DialContext(ctx, "tcp", fallbackIPv4+":8080")
	}
	if len(received) != 2 || received[0] == seed || received[1] == seed || received[0] == received[1] || received[0].UserData == received[1].UserData {
		t.Fatal("HTTP wrapper did not isolate every asynchronous dial")
	}
	connect := &goproxy.ProxyCtx{Req: &http.Request{Method: http.MethodConnect}}
	_, _ = proxy.Tr.DialContext(context.WithValue(context.Background(), goproxy.ProxyContextKey, connect), "tcp", fallbackIPv4+":443")
	if len(received) != 3 || received[2] != connect {
		t.Fatal("HTTP isolation copied CONNECT connection ownership")
	}
}
