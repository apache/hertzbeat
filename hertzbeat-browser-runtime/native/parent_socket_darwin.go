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
	"net"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
)

// The Mac broker and its browser share the host network. Only the broker that
// started this helper may send data requests, including HTTP CONNECT.
type parentSocketListener struct {
	*net.UnixListener
	parentPID int
}

func listenParentSocket(path string) (net.Listener, error) {
	parentPID := os.Getppid()
	if parentPID <= 1 || !filepath.IsAbs(path) || path != filepath.Clean(path) {
		return nil, errDenied
	}
	directory := filepath.Dir(path)
	resolved, err := filepath.EvalSymlinks(directory)
	if err != nil || resolved != directory {
		return nil, errDenied
	}
	info, err := os.Stat(directory)
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		return nil, errDenied
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) {
		return nil, errDenied
	}
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return nil, err
	}
	if err := unix.Fchmodat(unix.AT_FDCWD, path, 0600, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		listener.Close()
		return nil, err
	}
	return &parentSocketListener{UnixListener: listener, parentPID: parentPID}, nil
}

func (listener *parentSocketListener) Accept() (net.Conn, error) {
	for {
		conn, err := listener.AcceptUnix()
		if err != nil {
			return nil, err
		}
		raw, err := conn.SyscallConn()
		if err == nil {
			var peerPID int
			var queryErr error
			err = raw.Control(func(fd uintptr) {
				peerPID, queryErr = unix.GetsockoptInt(int(fd), unix.SOL_LOCAL, unix.LOCAL_PEERPID)
			})
			if err == nil && queryErr == nil && peerPID == listener.parentPID && peerPID == os.Getppid() {
				return conn, nil
			}
		}
		conn.Close()
	}
}
