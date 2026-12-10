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
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBindingIdentityUTF16Limits(t *testing.T) {
	fields := []struct {
		name string
		get  func(*Binding) *string
		max  int
	}{
		{"principal", func(value *Binding) *string { return &value.Principal }, 256},
		{"workspace", func(value *Binding) *string { return &value.Workspace }, 256},
		{"rootFlowId", func(value *Binding) *string { return &value.RootFlowID }, 200},
		{"targetId", func(value *Binding) *string { return &value.TargetID }, 200},
		{"collectorZone", func(value *Binding) *string { return &value.CollectorZone }, 200},
		{"browserSessionId", func(value *Binding) *string { return &value.BrowserSessionID }, 200},
	}
	for _, field := range fields {
		t.Run(field.name, func(t *testing.T) {
			for _, value := range []string{strings.Repeat("a", field.max), strings.Repeat("\u00e9", field.max), strings.Repeat("\U0001f642", field.max/2)} {
				policy := testPolicy()
				*field.get(&policy.Binding) = value
				if err := policy.validate(nil); err != nil {
					t.Fatalf("valid UTF-16 identity rejected: %v", err)
				}
			}
			for _, value := range []string{strings.Repeat("a", field.max+1), strings.Repeat("\u00e9", field.max-1) + "\U0001f642", "value\r", "value\n", "value\x00"} {
				policy := testPolicy()
				*field.get(&policy.Binding) = value
				if policy.validate(nil) == nil {
					t.Fatal("oversized or control identity accepted")
				}
			}
		})
	}
}

func testPolicy() Policy {
	return Policy{Protocol: protocol, Binding: Binding{Principal: "operator", Workspace: "workspace", RootFlowID: "root",
		TargetID: "target", CollectorZone: "zone", BrowserSessionID: "session", Revision: "0", ExpiresAt: time.Now().Add(time.Minute).UnixMilli()},
		ProtectedAddresses: []string{"10.254.254.254"}, Grants: []Grant{{Origin: "http://service.example:8080", Addresses: []string{"10.23.1.2"}, Private: true}}}
}

func TestRequestAuthorityAgreement(t *testing.T) {
	for _, target := range []struct {
		method, url, host string
		allowed           bool
	}{
		{"GET", "http://service.example:8080/path", "service.example:8080", true},
		{"GET", "http://service.example:8080/path", "other.example:8080", false},
		{"GET", "http://service.example:8080/path", "service.example:8081", false},
		{"GET", "https://service.example/path", "service.example", false},
		{"CONNECT", "service.example:443", "service.example:443", true},
		{"CONNECT", "service.example:443", "other.example:443", false},
	} {
		req := httptest.NewRequest(target.method, target.url, nil)
		req.Host = target.host
		_, err := requestOrigin(req)
		if (err == nil) != target.allowed {
			t.Fatalf("authority result for %s %s: %v", target.method, target.url, err)
		}
	}
}

func TestOrdinaryGrantCannotAuthorizeProtectedAddresses(t *testing.T) {
	for _, address := range []string{"127.0.0.1", "169.254.169.254", "100.100.100.200", "198.18.0.42", "::1", "fe80::1", "192.0.2.1"} {
		policy := testPolicy()
		policy.Grants[0].Addresses = []string{address}
		if err := policy.validate(nil); err == nil {
			t.Fatalf("hard denied address accepted: %s", address)
		}
	}
	policy := testPolicy()
	policy.ProtectedAddresses = []string{"10.23.1.2"}
	if err := policy.validate(nil); err == nil {
		t.Fatal("control-plane address accepted")
	}
}

func TestPrivateClassAndCanonicalPinsAreRequired(t *testing.T) {
	policy := testPolicy()
	policy.Grants[0].Private = false
	if policy.validate(nil) == nil {
		t.Fatal("private grant disguised as public")
	}
	policy = testPolicy()
	policy.Grants[0].Addresses = []string{"::ffff:10.23.1.2"}
	if policy.validate(nil) == nil {
		t.Fatal("noncanonical mapped pin accepted")
	}
}

func TestPrivateGrantRequiresTrustedControlPlaneInventory(t *testing.T) {
	policy := testPolicy()
	policy.ProtectedAddresses = nil
	if policy.validate(nil) == nil {
		t.Fatal("private grant admitted without control-plane inventory")
	}
}

func TestOnlyGlobalWorkspaceMayBeEmpty(t *testing.T) {
	policy := testPolicy()
	policy.Binding.Workspace = ""
	if err := policy.validate(nil); err != nil {
		t.Fatalf("global workspace rejected: %v", err)
	}
	for _, field := range []string{"principal", "rootFlowId", "targetId", "collectorZone", "browserSessionId"} {
		changed := policy
		switch field {
		case "principal":
			changed.Binding.Principal = ""
		case "rootFlowId":
			changed.Binding.RootFlowID = ""
		case "targetId":
			changed.Binding.TargetID = ""
		case "collectorZone":
			changed.Binding.CollectorZone = ""
		case "browserSessionId":
			changed.Binding.BrowserSessionID = ""
		}
		if changed.validate(nil) == nil {
			t.Fatalf("empty %s accepted", field)
		}
	}
}

func TestOrdinaryIPv6DefaultPortAuthorities(t *testing.T) {
	request := httptest.NewRequest("GET", "http://[2001:db8::1]/fixture", nil)
	request.Host = "[2001:db8::1]"
	origin, err := requestOrigin(request)
	if err != nil || origin != "http://[2001:db8::1]:80" {
		t.Fatalf("IPv6 default authority: %q %v", origin, err)
	}
	request.Host = "[2001:db8::1]:81"
	if _, err = requestOrigin(request); err == nil {
		t.Fatal("different IPv6 port accepted")
	}
}

func TestMappedIPv4TargetOriginsAndZeroPortsAreRejected(t *testing.T) {
	for _, origin := range []string{"https://[::ffff:192.168.1.2]:443", "https://[::ffff:c0a8:102]:443", "http://example.test:0"} {
		if _, _, err := canonicalOrigin(origin); err == nil {
			t.Fatalf("unsupported target origin accepted: %s", origin)
		}
	}
	for _, target := range []string{"[::ffff:192.168.1.2]:443", "[::ffff:c0a8:102]:443"} {
		request := httptest.NewRequest("CONNECT", target, nil)
		request.Host = target
		if _, err := requestOrigin(request); err == nil {
			t.Fatalf("mapped CONNECT authority accepted: %s", target)
		}
	}
}
