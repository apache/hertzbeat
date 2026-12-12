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
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestParentSocket(t *testing.T) {
	const pathKey = "HB_TEST_PARENT_SOCKET"
	const modeKey = "HB_TEST_PARENT_MODE"
	path := os.Getenv(pathKey)
	switch os.Getenv(modeKey) {
	case "serve":
		listener, err := listenParentSocket(path)
		if err != nil {
			t.Fatal(err)
		}
		defer listener.Close()
		fmt.Fprintln(os.Stdout, "ready")
		conn, err := listener.Accept()
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		if _, err := io.WriteString(conn, "owner"); err != nil {
			t.Fatal(err)
		}
		return
	case "other-client":
		if data := readParentReply(t, path); len(data) != 0 {
			t.Fatal("unrelated process received proxy data")
		}
		return
	}

	// Keep paths within Darwin's sockaddr_un limit even when TMPDIR is long.
	dir, err := os.MkdirTemp("/private/tmp", "hb-parent-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	path = filepath.Join(dir, "proxy.sock")
	if err := os.Chmod(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if listener, err := listenParentSocket(path); err == nil {
		listener.Close()
		t.Fatal("socket created outside a private directory")
	}
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	child := func(mode string) *exec.Cmd {
		cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestParentSocket$")
		cmd.Env = append(os.Environ(), pathKey+"="+path, modeKey+"="+mode)
		return cmd
	}
	server := child("serve")
	out, err := server.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	server.Stderr = os.Stderr
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if server.ProcessState == nil {
			server.Process.Kill()
			server.Wait()
		}
	}()
	if ready, err := bufio.NewReader(out).ReadString('\n'); err != nil || ready != "ready\n" {
		t.Fatalf("proxy start: %q, %v", ready, err)
	}
	if info, err := os.Lstat(path); err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("unexpected socket permissions: %v, %v", info, err)
	}
	if output, err := child("other-client").CombinedOutput(); err != nil {
		t.Fatalf("unrelated client: %s, %v", output, err)
	}
	if data := readParentReply(t, path); string(data) != "owner" {
		t.Fatal("owner did not receive the reply")
	}
	if err := server.Wait(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		t.Fatalf("socket was not removed on close: %v", err)
	}
}

func readParentReply(t *testing.T, path string) []byte {
	t.Helper()
	conn, err := net.DialTimeout("unix", path, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := conn.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(conn)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
