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
	"io"
	"net"
	"net/http"
	"net/textproto"
	"sync"
)

// net/http replaces Host with the absolute request URI's authority. Validate the
// original first header before that normalization, then replay its bytes intact.
// The owning HTTP server disables keepalive, so a second HTTP request is never admitted.
type authorityListener struct{ net.Listener }

func (listener authorityListener) Accept() (net.Conn, error) {
	return listener.accept(false)
}

func (listener authorityListener) accept(browserAuthentication bool) (net.Conn, error) {
	connection, err := listener.Listener.Accept()
	if err != nil {
		return nil, err
	}
	return &authorityConn{Conn: connection, browserAuthentication: browserAuthentication}, nil
}

type authorityConn struct {
	net.Conn
	browserAuthentication bool
	once                  sync.Once
	reader                io.Reader
	err                   error
}

func (connection *authorityConn) Read(buffer []byte) (int, error) {
	connection.once.Do(func() {
		reader := bufio.NewReaderSize(connection.Conn, 16384)
		var header bytes.Buffer
		for {
			line, err := reader.ReadSlice('\n')
			if err != nil || header.Len()+len(line) > 16384 || !bytes.HasSuffix(line, []byte("\r\n")) {
				connection.err = errDenied
				return
			}
			header.Write(line)
			if bytes.Equal(line, []byte("\r\n")) {
				break
			}
		}
		firstLine := bytes.Index(header.Bytes(), []byte("\r\n"))
		if firstLine < 0 {
			connection.err = errDenied
			return
		}
		fields, err := textproto.NewReader(bufio.NewReader(bytes.NewReader(header.Bytes()[firstLine+2:]))).ReadMIMEHeader()
		if err != nil || len(fields.Values("Host")) != 1 {
			connection.err = errDenied
			return
		}
		request, err := http.ReadRequest(bufio.NewReader(bytes.NewReader(header.Bytes())))
		if err != nil {
			connection.err = errDenied
			return
		}
		request.Host = fields.Get("Host")
		if connection.browserAuthentication {
			// The original header still goes to the browser-authentication handler.
			request.Header.Del("Proxy-Authorization")
		}
		if _, err := requestOrigin(request); err != nil {
			connection.err = errDenied
			return
		}
		connection.reader = io.MultiReader(bytes.NewReader(header.Bytes()), reader)
	})
	if connection.err != nil {
		return 0, connection.err
	}
	return connection.reader.Read(buffer)
}
