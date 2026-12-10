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
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
)

// Browser proxy credentials are issued once on the owner's control pipe.
type browserProxyEndpoint struct {
	Type     string `json:"type"`
	Protocol string `json:"protocol"`
	Port     int    `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
}

func privateControlPipe(file *os.File) bool {
	info, err := file.Stat()
	return err == nil && info.Mode()&(os.ModeNamedPipe|os.ModeSocket) != 0
}

func serveBrowserProxy(owner *engine) error {
	if !privateControlPipe(os.Stdin) || !privateControlPipe(os.Stdout) {
		return errors.New("browser proxy requires private control pipes")
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	endpoint := browserProxyEndpoint{
		Type: "browserProxy", Protocol: protocol, Port: listener.Addr().(*net.TCPAddr).Port,
		Username: "hertzbeat", Password: rand.Text(),
	}
	handler := authenticateBrowserProxy(endpoint.Username, endpoint.Password, owner)
	if err := json.NewEncoder(os.Stdout).Encode(endpoint); err != nil {
		return err
	}
	// Closing inherited stdin does not interrupt a blocking pipe read on every host.
	// The control deadline must also work while a stalled parent still owns the write end.
	control, input := io.Pipe()
	defer control.Close()
	go func() {
		_, err := io.Copy(input, os.Stdin)
		_ = input.CloseWithError(err)
	}()
	serveTargetProxy(owner, browserProxyListener{authorityListener{listener}}, handler, control, os.Stdout)
	return nil
}

type browserProxyListener struct{ authorityListener }

func (listener browserProxyListener) Accept() (net.Conn, error) {
	return listener.accept(true)
}

func authenticateBrowserProxy(username, password string, next http.Handler) http.Handler {
	expected := []byte("Basic " + base64.StdEncoding.EncodeToString([]byte(username+":"+password)))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		values := r.Header.Values("Proxy-Authorization")
		if len(values) != 1 || subtle.ConstantTimeCompare([]byte(values[0]), expected) != 1 {
			w.Header().Set("Proxy-Authenticate", `Basic realm="HertzBeat"`)
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusProxyAuthRequired)
			return
		}
		r.Header.Del("Proxy-Authorization")
		next.ServeHTTP(w, r)
	})
}
