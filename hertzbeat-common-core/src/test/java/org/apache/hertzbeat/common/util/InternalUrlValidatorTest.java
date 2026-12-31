/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.common.util;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Arrays;
import java.util.Collections;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * Test case for {@link InternalUrlValidator}
 */
class InternalUrlValidatorTest {

    @Test
    void testNullAndBlankRejected() {
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate((String) null));
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(""));
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate("   "));
    }

    @Test
    void testSchemeRestrictedToHttpAndHttps() {
        assertDoesNotThrow(() -> InternalUrlValidator.validate("http://8.8.8.8/"));
        assertDoesNotThrow(() -> InternalUrlValidator.validate("https://8.8.8.8/"));
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate("ftp://8.8.8.8/"));
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate("file:///etc/passwd"));
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate("gopher://8.8.8.8/"));
    }

    @ParameterizedTest
    @ValueSource(strings = {
        // loopback IPv4
        "http://127.0.0.1/",
        "http://127.255.255.255/",
        "http://localhost/",
        // loopback IPv6
        "http://[::1]/",
        // link-local IPv4 (169.254.0.0/16) — cloud metadata attack vector
        "http://169.254.169.254/latest/meta-data/",
        "http://169.254.1.1/",
        // link-local IPv6 (fe80::/10)
        "http://[fe80::1]/",
        // RFC-1918 private ranges
        "http://10.0.0.1/",
        "http://10.255.255.255/",
        "http://172.16.0.1/",
        "http://172.31.255.255/",
        "http://192.168.1.1/",
        "http://192.168.255.255/",
        // any-local / unspecified
        "http://0.0.0.0/",
        "http://[::]/",
        // multicast
        "http://224.0.0.1/",
        "http://255.255.255.255/",
        // reserved 240.0.0.0/4
        "http://240.0.0.1/",
        "http://255.255.255.254/",
        // CGNAT shared address space 100.64.0.0/10
        "http://100.64.0.1/",
        "http://100.127.255.254/",
        // documentation prefixes (should never be routed to)
        "http://192.0.2.1/",
        "http://198.51.100.1/",
        "http://203.0.113.1/",
        "http://192.0.0.1/",
        // IPv6 ULA fc00::/7
        "http://[fc00::1]/",
        "http://[fd00::1]/",
        // IPv6 documentation prefix
        "http://[2001:db8::1]/",
        // 0.0.0.0/8 "this network" (non-zero addresses bypass InetAddress.isAnyLocalAddress())
        "http://0.0.0.1/",
        "http://0.1.2.3/",
        "http://0.255.255.255/",
        // 198.18.0.0/15 benchmarking (RFC 2544)
        "http://198.18.0.1/",
        "http://198.19.255.254/",
        // IPv4-compatible IPv6 ::/96 (not unwrapped by InetAddress)
        "http://[::127.0.0.1]/",
        "http://[::169.254.169.254]/",
        "http://[::10.0.0.1]/",
        // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
        "http://[64:ff9b::127.0.0.1]/",
        "http://[64:ff9b::169.254.169.254]/",
        "http://[64:ff9b:1::127.0.0.1]/",
        // 6to4 (2002::/16) embedding loopback / link-local IPv4
        "http://[2002:7f00:0001::]/",
        "http://[2002:a9fe:a9fe::]/"
    })
    void testInternalAndReservedAddressesRejected(String url) {
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(url),
            "Expected rejection for: " + url);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        // public IPv4 addresses
        "http://8.8.8.8/",
        "http://1.1.1.1/",
        "https://93.184.216.34/",
        // public IPv6 (Google DNS)
        "http://[2001:4860:4860::8888]/",
        // NAT64 and 6to4 embedding public IPv4 (8.8.8.8)
        "http://[64:ff9b::8.8.8.8]/",
        "http://[2002:0808:0808::]/",
        // with port and path
        "https://8.8.8.8:443/api/webhook",
        "http://93.184.216.34:8080/notify?token=abc"
    })
    void testPublicAddressesAccepted(String url) {
        assertDoesNotThrow(() -> InternalUrlValidator.validate(url),
            "Expected acceptance for: " + url);
    }

    @Test
    void testMalformedUrlRejected() {
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate("not a url"));
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate("http://"));
    }

    @Test
    void testAllowlistExactHostAllowsInternalEndpoint() {
        // Administrator explicitly allows the self-hosted notification host
        assertDoesNotThrow(() -> InternalUrlValidator.validate(
                "http://localhost:8080/gotify/token", Collections.singletonList("localhost")));
        assertDoesNotThrow(() -> InternalUrlValidator.validate(
                "http://192.168.1.10:8080/notify", Collections.singletonList("192.168.1.10")));
        // Host matching is case-insensitive
        assertDoesNotThrow(() -> InternalUrlValidator.validate(
                "http://LOCALHOST:8080/notify", Collections.singletonList("localhost")));
        // Allowlisted host still must use http/https scheme
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(
                "ftp://localhost/notify", Collections.singletonList("localhost")));
    }

    @Test
    void testAllowlistWildcardSubdomain() {
        // *.example.com matches subdomains but not the bare domain
        assertDoesNotThrow(() -> InternalUrlValidator.validate(
                "http://ntfy.example.com/alerts", Collections.singletonList("*.example.com")));
        assertDoesNotThrow(() -> InternalUrlValidator.validate(
                "http://a.b.example.com/alerts", Collections.singletonList("*.example.com")));
        // The bare apex domain is NOT matched by *.example.com.
        // Uses an IP literal so the assertion stays DNS-independent (127.0.0.1 is always loopback).
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(
                "http://127.0.0.1/alerts", Collections.singletonList("*.127.0.0.1")));
    }

    @Test
    void testAllowlistDoesNotBypassUnlistedHosts() {
        // Without the host in the allowlist, internal addresses are still rejected
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(
                "http://localhost/", Collections.singletonList("other.host")));
        // Empty allowlist behaves like the strict default
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(
                "http://localhost/", Collections.emptyList()));
        // Null allowlist behaves like the strict default
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(
                "http://localhost/", null));
    }

    @Test
    void testAllowlistMatchingIgnoresEntriesWithWhitespace() {
        assertDoesNotThrow(() -> InternalUrlValidator.validate(
                "http://localhost:8080/notify", Arrays.asList(" localhost ", "other.host")));
    }

    @Test
    void testAllowlistRejectsDegenerateWildcard() {
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(
                "http://127.0.0.1./alerts", Collections.singletonList("*.")));
        assertThrows(IllegalArgumentException.class, () -> InternalUrlValidator.validate(
                "http://localhost./alerts", Collections.singletonList("*.")));
    }
}
