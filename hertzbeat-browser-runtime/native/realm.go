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
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"runtime"
	"slices"
	"strings"
)

func normalizeRoutes(data []byte, ipv6 bool) ([]string, error) {
	if len(data) > 1048576 {
		return nil, errDenied
	}
	rows := []string{}
	for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		fields := strings.Fields(line)
		if len(fields) == 0 || fields[0] == "Iface" {
			continue
		}
		indices := []int{0, 1, 2, 3, 6, 7, 8, 9, 10}
		if ipv6 {
			indices = []int{0, 1, 2, 3, 4, 5, 8, 9}
		}
		row := []string{}
		for _, index := range indices {
			if index >= len(fields) {
				return nil, errDenied
			}
			row = append(row, fields[index])
		}
		rows = append(rows, strings.Join(row, " "))
		if len(rows) > 4096 {
			return nil, errDenied
		}
	}
	slices.Sort(rows)
	return rows, nil
}

func readRoutes(path string, ipv6 bool) ([]string, error) {
	file, err := os.Open(path)
	if err != nil {
		if ipv6 && os.IsNotExist(err) {
			return []string{"unavailable"}, nil
		}
		return nil, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, 1048577))
	if err != nil {
		return nil, err
	}
	return normalizeRoutes(data, ipv6)
}

func networkRealmSignature() ([]string, string, error) {
	local, err := localAddresses()
	if err != nil {
		return nil, "", err
	}
	value := map[string]any{"platform": runtime.GOOS, "localAddresses": local}
	if err := addPlatformRoutes(value); err != nil {
		return nil, "", err
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return nil, "", err
	}
	digest := sha256.Sum256(encoded)
	return local, hex.EncodeToString(digest[:]), nil
}

func (engine *engine) realmValid() bool {
	_, signature, err := networkRealmSignature()
	if err == nil && signature == engine.networkSignature {
		return true
	}
	engine.close()
	if engine.onFailure != nil {
		engine.onFailure()
	}
	return false
}
