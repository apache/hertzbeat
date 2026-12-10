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
	"net/netip"
	"slices"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

func testRouteAddress(address string, zone uint32) windows.RawSockaddrInet {
	ip := netip.MustParseAddr(address)
	var raw windows.RawSockaddrInet
	if ip.Is4() {
		*(*windows.RawSockaddrInet4)(unsafe.Pointer(&raw)) = windows.RawSockaddrInet4{Family: windows.AF_INET, Addr: ip.As4()}
	} else {
		*(*windows.RawSockaddrInet6)(unsafe.Pointer(&raw)) = windows.RawSockaddrInet6{Family: windows.AF_INET6, Addr: ip.As16(), Scope_id: zone}
	}
	return raw
}

func TestWindowsRouteIdentity(t *testing.T) {
	link := windows.MibIpInterfaceRow{Family: windows.AF_INET6, InterfaceLuid: 21, InterfaceIndex: 7, Metric: 10, Connected: 1}
	route := windows.MibIpForwardRow2{
		InterfaceLuid: link.InterfaceLuid, InterfaceIndex: link.InterfaceIndex, Metric: 20,
		DestinationPrefix: windows.IpAddressPrefix{Prefix: testRouteAddress("2001:db8::", 0), PrefixLength: 64},
		NextHop:           testRouteAddress("fe80::1", 7),
	}
	v4Link := windows.MibIpInterfaceRow{Family: windows.AF_INET, InterfaceLuid: 21, InterfaceIndex: 7, Metric: 12}
	v4Route := windows.MibIpForwardRow2{InterfaceLuid: 21, InterfaceIndex: 7,
		DestinationPrefix: windows.IpAddressPrefix{Prefix: testRouteAddress("0.0.0.0", 0)},
		NextHop:           testRouteAddress("192.0.2.1", 0),
	}
	rows := func(links []windows.MibIpInterfaceRow, routes ...windows.MibIpForwardRow2) []string {
		t.Helper()
		result, err := windowsRouteRows(routes, links)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	links := []windows.MibIpInterfaceRow{link, v4Link}
	before := rows(links, v4Route, route)
	route.Age, route.ValidLifetime, route.PreferredLifetime = 5, 300, 100
	if !slices.Equal(before, rows(links, route, v4Route)) {
		t.Fatal("route enumeration order or running time changed identity")
	}
	for _, change := range []func(*windows.MibIpForwardRow2){
		func(r *windows.MibIpForwardRow2) { r.NextHop = testRouteAddress("fe80::2", 7) },
		func(r *windows.MibIpForwardRow2) { r.NextHop = testRouteAddress("fe80::1", 8) },
		func(r *windows.MibIpForwardRow2) { r.DestinationPrefix.PrefixLength++ },
		func(r *windows.MibIpForwardRow2) { r.Metric++ },
	} {
		changed := route
		change(&changed)
		if slices.Equal(before, rows(links, changed, v4Route)) {
			t.Fatal("route selection changed without a change in identity")
		}
	}
	links[0].Metric++
	if slices.Equal(before, rows(links, route, v4Route)) {
		t.Fatal("interface route metric missing from identity")
	}
	if _, err := windowsRouteRows([]windows.MibIpForwardRow2{route}, links[1:]); err == nil {
		t.Fatal("route with missing interface was accepted")
	}
}

func TestWindowsReadsNativeRoutes(t *testing.T) {
	realm := map[string]any{}
	if err := addPlatformRoutes(realm); err != nil {
		t.Fatal(err)
	}
	if rows, ok := realm["routes"].([]string); !ok || len(rows) == 0 {
		t.Fatal("native routing table missing from identity")
	}
}
