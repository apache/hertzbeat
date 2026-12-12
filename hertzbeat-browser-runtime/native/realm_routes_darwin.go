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
	"encoding/json"
	"slices"

	"golang.org/x/net/route"
	"golang.org/x/sys/unix"
)

func addPlatformRoutes(identity map[string]any) error {
	for name, family := range map[string]int{"ipv4Routes": unix.AF_INET, "ipv6Routes": unix.AF_INET6} {
		raw, err := route.FetchRIB(family, route.RIBTypeRoute, 0)
		if err != nil {
			return err
		}
		if len(raw) > 1048576 {
			return errDenied
		}
		messages, err := route.ParseRIB(route.RIBTypeRoute, raw)
		if err != nil {
			return err
		}
		rows, err := darwinRouteRows(messages)
		if err != nil {
			return err
		}
		identity[name] = rows
	}
	return nil
}

func darwinRouteRows(messages []route.Message) ([]string, error) {
	rows := []string{}
	for _, message := range messages {
		entry, ok := message.(*route.RouteMessage)
		if !ok {
			return nil, errDenied
		}
		// Ordinary traffic populates host clones and neighbor-cache entries. Explicit
		// static, redirect and reject routes still affect where a grant can connect.
		if entry.Flags&(unix.RTF_WASCLONED|unix.RTF_LLINFO) != 0 &&
			entry.Flags&(unix.RTF_STATIC|unix.RTF_DYNAMIC|unix.RTF_MODIFIED|unix.RTF_REJECT|unix.RTF_BLACKHOLE) == 0 {
			continue
		}
		if len(rows) >= 4096 || len(entry.Addrs) <= unix.RTAX_NETMASK ||
			entry.Addrs[unix.RTAX_DST] == nil || entry.Addrs[unix.RTAX_GATEWAY] == nil {
			return nil, errDenied
		}
		// Exclude kernel reference bookkeeping, counters and routing-message IDs.
		fields := []any{entry.Index, entry.Flags &^ (unix.RTF_DONE | unix.RTF_IFREF),
			entry.Addrs[unix.RTAX_DST], entry.Addrs[unix.RTAX_GATEWAY], entry.Addrs[unix.RTAX_NETMASK]}
		encoded, err := json.Marshal(fields)
		if err != nil {
			return nil, err
		}
		rows = append(rows, string(encoded))
	}
	slices.Sort(rows)
	return rows, nil
}
