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
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"testing"
	"time"
)

func TestBrowserProxyExitsIfParentOmitsBootstrap(t *testing.T) {
	const marker = "HERTZBEAT_TEST_IDLE_PROXY_CHILD"
	if os.Getenv(marker) == "1" {
		owner, err := newEngine()
		if err != nil {
			t.Fatal(err)
		}
		defer owner.close()
		if err := serveBrowserProxy(owner); err != nil {
			t.Fatal(err)
		}
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	child := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestBrowserProxyExitsIfParentOmitsBootstrap$")
	child.Env = append(os.Environ(), marker+"=1")
	input, err := child.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer input.Close()
	output, err := child.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}
	var endpoint struct{ Type string }
	err = json.NewDecoder(output).Decode(&endpoint)
	if err != nil || endpoint.Type != "browserProxy" {
		cancel()
		_ = child.Wait()
		t.Fatal("browser proxy failed to advertise its endpoint")
	}
	if err := child.Wait(); err != nil {
		t.Fatal("idle helper failed to exit while the parent kept stdin open", err)
	}
}

func TestBrowserProxyAuthenticatesBeforeForwarding(t *testing.T) {
	const user, password = "hertzbeat", "fixture-session"
	header := "Basic " + base64.StdEncoding.EncodeToString([]byte(user+":"+password))
	seen := 0
	handler := authenticateBrowserProxy(user, password, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen++
		if len(r.Header.Values("Proxy-Authorization")) > 0 {
			t.Error("proxy credentials reached the destination handler")
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	server := httptest.NewUnstartedServer(handler)
	server.Listener = browserProxyListener{authorityListener{server.Listener}}
	server.Start()
	defer server.Close()
	proxyURL, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	transport := &http.Transport{Proxy: http.ProxyURL(proxyURL), DisableKeepAlives: true}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport}
	for _, tc := range []struct {
		values []string
		want   int
	}{
		{nil, http.StatusProxyAuthRequired},
		{[]string{"Basic incorrect"}, http.StatusProxyAuthRequired},
		{[]string{header, header}, http.StatusProxyAuthRequired},
		{[]string{header}, http.StatusNoContent},
	} {
		req, err := http.NewRequest(http.MethodGet, "http://fixture.example/page", nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, v := range tc.values {
			req.Header.Add("Proxy-Authorization", v)
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != tc.want {
			t.Fatalf("expected HTTP %d, got %d", tc.want, res.StatusCode)
		}
		if tc.want == http.StatusProxyAuthRequired && res.Header.Get("Proxy-Authenticate") == "" {
			t.Fatal("missing proxy authentication challenge")
		}
	}
	if seen != 1 {
		t.Fatalf("expected exactly one authenticated request, got %d", seen)
	}
}

func TestBrowserEndpointRequiresPipes(t *testing.T) {
	file, err := os.CreateTemp(t.TempDir(), "control")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if privateControlPipe(file) {
		t.Fatal("a regular file cannot receive browser credentials")
	}
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	defer w.Close()
	if !privateControlPipe(r) || !privateControlPipe(w) {
		t.Fatal("private process pipes must be accepted")
	}
}
