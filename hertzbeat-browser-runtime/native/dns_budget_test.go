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
	"net/http/httptest"
	"testing"
	"time"
)

func TestDNSBudgetSlowTarget(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	calls := 0
	owner.lookup = func(ctx context.Context, _ string, _ *net.Resolver) ([]net.IP, error) {
		calls++
		select {
		case <-time.After(3800 * time.Millisecond):
			return []net.IP{net.ParseIP("10.23.1.2")}, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	values, err := owner.current.addresses(context.Background(), "service.example")
	if err != nil || len(values) != 1 || calls != 1 {
		t.Fatalf("slow valid lookup: values=%v err=%v calls=%d", values, err, calls)
	}
}

func TestDNSBudgetBoundedAndCancelled(t *testing.T) {
	for _, mode := range []string{"budget", "parent", "epoch", "close"} {
		t.Run(mode, func(t *testing.T) {
			policy := testPolicy()
			if mode == "epoch" {
				policy.Binding.ExpiresAt = time.Now().Add(150 * time.Millisecond).UnixMilli()
			}
			owner := fixtureEngine(t, policy)
			calls := 0
			owner.lookup = func(ctx context.Context, _ string, _ *net.Resolver) ([]net.IP, error) {
				calls++
				<-ctx.Done()
				return nil, ctx.Err()
			}
			if mode == "close" {
				timer := time.AfterFunc(150*time.Millisecond, owner.close)
				defer timer.Stop()
			}
			ctx := context.Background()
			if mode == "parent" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithTimeout(ctx, 150*time.Millisecond)
				defer cancel()
			}
			start := time.Now()
			_, err := owner.current.addresses(ctx, "service.example")
			elapsed := time.Since(start)
			if err == nil || calls != 1 {
				t.Fatalf("unbounded/retried lookup: err=%v calls=%d", err, calls)
			}
			if mode == "budget" {
				if elapsed < 4500*time.Millisecond || elapsed > 5500*time.Millisecond {
					t.Fatalf("budget duration %v", elapsed)
				}
			} else if elapsed > 700*time.Millisecond {
				t.Fatalf("cancellation duration %v", elapsed)
			}
		})
	}
}

func TestDNSBudgetSmokescreenUsesCoordinatedDeadline(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	calls := 0
	owner.lookup = func(ctx context.Context, _ string, _ *net.Resolver) ([]net.IP, error) {
		calls++
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) < 4500*time.Millisecond || time.Until(deadline) > 4750*time.Millisecond {
			t.Errorf("unexpected DNS context budget: %v", time.Until(deadline))
		}
		return []net.IP{net.ParseIP("10.23.1.2")}, nil
	}
	owner.dial = func(context.Context, string, string) (net.Conn, error) { return nil, errors.New("synthetic-dial-stop") }
	owner.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "http://service.example:8080/fixture", nil))
	if calls == 0 {
		t.Fatal("DNS resolution not reached")
	}
}
