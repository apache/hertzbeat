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
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPracticeUsesGrantedDocumentWithoutNetwork(t *testing.T) {
	for _, granted := range []bool{false, true} {
		policy := testPolicy()
		policy.Grants = nil
		if granted {
			policy.Grants = []Grant{{Origin: practiceOrigin, Addresses: []string{practicePin}, Private: true}}
		}
		proxy := fixtureEngine(t, policy)
		proxy.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
			t.Error("practice attempted DNS")
			return nil, errors.New("offline")
		}
		proxy.dial = func(context.Context, string, string) (net.Conn, error) {
			t.Error("practice attempted an upstream connection")
			return nil, errors.New("offline")
		}
		observed := proxy.current.inspect(practiceOrigin)
		if !observed.Private || observed.Eligibility != "APPROVABLE" || len(observed.Addresses) != 1 {
			t.Fatalf("expected a private practice target, got %s", observed.Eligibility)
		}
		response := httptest.NewRecorder()
		proxy.ServeHTTP(response, httptest.NewRequest(http.MethodGet, practiceOrigin+"/en-us/", nil))
		if granted {
			if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "training-sign-in") {
				t.Fatalf("granted practice login returned %d without its form", response.Code)
			}
		} else if response.Code != http.StatusForbidden {
			t.Fatalf("ungranted practice access returned %d", response.Code)
		}
		for _, other := range []string{"https://practice.hertzbeat.invalid:443", "http://practice.hertzbeat.invalid:8080"} {
			if got := proxy.current.inspect(other); got.Eligibility == "APPROVABLE" {
				t.Errorf("unexpected alternate practice transport %s", other)
			}
		}
	}
}

func TestProtectedPracticePinRemainsUnavailable(t *testing.T) {
	policy := testPolicy()
	policy.Grants = nil
	policy.ProtectedAddresses = append(policy.ProtectedAddresses, practicePin)
	proxy := fixtureEngine(t, policy)
	if got := proxy.current.inspect(practiceOrigin); got.Eligibility != "HARD_DENY" {
		t.Fatalf("protected practice pin appeared as %s", got.Eligibility)
	}
}
