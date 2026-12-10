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
	"fmt"
	"net/netip"
	"slices"
	"strconv"
	"unsafe"

	"golang.org/x/sys/windows"
)

func addPlatformRoutes(identity map[string]any) error {
	var routes *windows.MibIpForwardTable2
	if err := windows.GetIpForwardTable2(windows.AF_UNSPEC, &routes); err != nil {
		return err
	}
	if routes == nil {
		return errDenied
	}
	defer windows.FreeMibTable(unsafe.Pointer(routes))
	var links *windows.MibIpInterfaceTable
	if err := windows.GetIpInterfaceTable(windows.AF_UNSPEC, &links); err != nil {
		return err
	}
	if links == nil {
		return errDenied
	}
	defer windows.FreeMibTable(unsafe.Pointer(links))
	if routes.NumEntries > 4096 || links.NumEntries > 4096 {
		return errDenied
	}
	rows, err := windowsRouteRows(routes.Rows(), unsafe.Slice(&links.Table[0], links.NumEntries))
	if err != nil {
		return err
	}
	identity["routes"] = rows
	return nil
}

func windowsRouteAddress(raw *windows.RawSockaddrInet) (netip.Addr, error) {
	switch raw.Family {
	case windows.AF_INET:
		return netip.AddrFrom4((*windows.RawSockaddrInet4)(unsafe.Pointer(raw)).Addr), nil
	case windows.AF_INET6:
		v6 := (*windows.RawSockaddrInet6)(unsafe.Pointer(raw))
		address := netip.AddrFrom16(v6.Addr)
		if v6.Scope_id != 0 {
			address = address.WithZone(strconv.FormatUint(uint64(v6.Scope_id), 10))
		}
		return address, nil
	default:
		return netip.Addr{}, errDenied
	}
}

func windowsRouteRows(routes []windows.MibIpForwardRow2, links []windows.MibIpInterfaceRow) ([]string, error) {
	type interfaceID struct {
		luid   uint64
		index  uint32
		family uint16
	}
	byID := make(map[interfaceID]*windows.MibIpInterfaceRow, len(links))
	for i := range links {
		link := &links[i]
		id := interfaceID{link.InterfaceLuid, link.InterfaceIndex, link.Family}
		if byID[id] != nil {
			return nil, errDenied
		}
		byID[id] = link
	}
	rows := make([]string, 0, len(routes))
	for _, r := range routes {
		prefix := r.DestinationPrefix
		link := byID[interfaceID{r.InterfaceLuid, r.InterfaceIndex, prefix.Prefix.Family}]
		destination, err := windowsRouteAddress(&prefix.Prefix)
		if err != nil || int(prefix.PrefixLength) > destination.BitLen() || link == nil || prefix.Prefix.Family != r.NextHop.Family {
			return nil, errDenied
		}
		nextHop, err := windowsRouteAddress(&r.NextHop)
		if err != nil {
			return nil, err
		}
		// Windows selects by prefix and the combined route and per-family interface metrics.
		// Age and remaining lifetimes change even when the forwarding path stays the same.
		rows = append(rows, fmt.Sprintf("%d %d %s/%d %s %d %d %d %d %d %d",
			r.InterfaceLuid, r.InterfaceIndex, destination, prefix.PrefixLength, nextHop,
			r.Metric, link.Metric, link.Connected, link.DisableDefaultRoutes, r.Protocol, r.Loopback))
	}
	slices.Sort(rows)
	return rows, nil
}
