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
	"reflect"
	"testing"
)

func TestRouteSignatureIgnoresTrafficCountersAndBindsDestinations(t *testing.T) {
	first := []byte("Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\neth0 00000000 0100000A 0003 0 10 100 00000000 0 0 0\n")
	second := []byte("Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\neth0 00000000 0100000A 0003 9 99 100 00000000 0 0 0\n")
	a, err := normalizeRoutes(first, false)
	if err != nil {
		t.Fatal(err)
	}
	b, err := normalizeRoutes(second, false)
	if err != nil || !reflect.DeepEqual(a, b) {
		t.Fatal("traffic counters changed route identity")
	}
	c, err := normalizeRoutes([]byte("eth0 00000000 0200000A 0003 0 10 100 00000000 0 0 0"), false)
	if err != nil || reflect.DeepEqual(a, c) {
		t.Fatal("gateway change was not bound")
	}
}
