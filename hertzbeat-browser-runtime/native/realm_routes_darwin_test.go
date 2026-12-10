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
	"slices"
	"testing"

	"golang.org/x/net/route"
	"golang.org/x/sys/unix"
)

func TestDarwinRouteIdentity(t *testing.T) {
	makeRoute := func(destination, gateway byte, index, flags int) *route.RouteMessage {
		return &route.RouteMessage{
			Index: index, Flags: flags,
			Addrs: []route.Addr{
				unix.RTAX_DST:     &route.Inet4Addr{IP: [4]byte{192, 0, 2, destination}},
				unix.RTAX_GATEWAY: &route.Inet4Addr{IP: [4]byte{192, 0, 2, gateway}},
				unix.RTAX_NETMASK: &route.Inet4Addr{IP: [4]byte{255, 255, 255, 0}},
			},
		}
	}
	rows := func(messages ...route.Message) []string {
		t.Helper()
		result, err := darwinRouteRows(messages)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	flags := unix.RTF_UP | unix.RTF_GATEWAY
	first := makeRoute(0, 1, 2, flags)
	second := makeRoute(128, 2, 3, flags)
	baseline := rows(first, second)
	traffic := makeRoute(7, 1, 2, flags|unix.RTF_HOST|unix.RTF_WASCLONED)
	first.Seq, first.ID = 10, 20
	if !slices.Equal(baseline, rows(second, traffic, first)) {
		t.Fatal("lookup cache or order changed route identity")
	}
	traffic.Flags |= unix.RTF_STATIC
	if slices.Equal(baseline, rows(first, second, traffic)) {
		t.Fatal("explicit host route was mistaken for traffic")
	}
	for _, changed := range []*route.RouteMessage{
		makeRoute(0, 3, 2, flags), makeRoute(0, 1, 3, flags),
		makeRoute(64, 1, 2, flags), makeRoute(0, 1, 2, flags|unix.RTF_REJECT),
	} {
		if slices.Equal(baseline, rows(changed, second)) {
			t.Fatal("routing decision missing from identity")
		}
	}
	first.Addrs[unix.RTAX_NETMASK] = &route.Inet4Addr{IP: [4]byte{255, 255, 0, 0}}
	if slices.Equal(baseline, rows(first, second)) {
		t.Fatal("netmask missing from route identity")
	}
	if _, err := darwinRouteRows([]route.Message{&route.RouteMessage{Flags: flags}}); err == nil {
		t.Fatal("incomplete route was accepted")
	}
}

func TestDarwinIPv6RouteZone(t *testing.T) {
	gateway := &route.Inet6Addr{IP: [16]byte{0xfe, 0x80, 15: 1}, ZoneID: 3}
	entry := &route.RouteMessage{Flags: unix.RTF_UP | unix.RTF_GATEWAY, Index: 2, Addrs: []route.Addr{
		unix.RTAX_DST: &route.Inet6Addr{}, unix.RTAX_GATEWAY: gateway, unix.RTAX_NETMASK: &route.Inet6Addr{},
	}}
	old, err := darwinRouteRows([]route.Message{entry})
	if err != nil {
		t.Fatal(err)
	}
	gateway.ZoneID++
	updated, err := darwinRouteRows([]route.Message{entry})
	if err != nil || slices.Equal(old, updated) {
		t.Fatal("IPv6 gateway zone missing from route identity")
	}
}
