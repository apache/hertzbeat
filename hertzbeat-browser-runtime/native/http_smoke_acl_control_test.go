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
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/stripe/smokescreen/pkg/smokescreen"
	acl "github.com/stripe/smokescreen/pkg/smokescreen/acl/v1"
)

type httpControlDenyACL struct{ calls atomic.Int32 }

func (decider *httpControlDenyACL) Decide(args acl.DecideArgs) (acl.Decision, error) {
	decider.calls.Add(1)
	return acl.Decision{Result: acl.Deny, Reason: "synthetic-deny"}, nil
}

func TestHTTPContextSmokeACLDenialRemains407WithoutDial(t *testing.T) {
	for _, wrapped := range []bool{false, true} {
		t.Run(map[bool]string{false: "original", true: "isolated"}[wrapped], func(t *testing.T) {
			policy := fallbackPolicy()
			policy.Grants[0].Origin = "http://service.example:8080"
			policy.Grants[0].Addresses = []string{fallbackIPv4}
			owner := fallbackEngine(t, policy, fallbackIPv4)
			var dials atomic.Int32
			owner.dial = func(context.Context, string, string) (net.Conn, error) {
				dials.Add(1)
				return nil, errDenied
			}
			decider := &httpControlDenyACL{}
			config := smokescreen.NewConfig()
			config.Log.SetOutput(io.Discard)
			config.Resolver = owner.current
			config.ProxyDialTimeout = owner.current.dial
			config.RoleFromRequest = func(*http.Request) (string, error) { return "synthetic-role", nil }
			config.EgressACL = decider
			proxy := smokescreen.BuildProxy(config)
			if wrapped {
				isolateHTTPDialContexts(proxy)
			}
			owner.current.proxy = proxy
			response := httptest.NewRecorder()
			owner.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil))
			if response.Code != 407 || dials.Load() != 0 || decider.calls.Load() != 1 {
				t.Fatalf("Smoke ACL denial changed: status=%d dials=%d ACLcalls=%d", response.Code, dials.Load(), decider.calls.Load())
			}
			t.Logf("HTTP_CONTROL mode=smoke-acl-deny isolated=%t status=%d dials=%d ACLcalls=%d", wrapped, response.Code, dials.Load(), decider.calls.Load())
		})
	}
}
