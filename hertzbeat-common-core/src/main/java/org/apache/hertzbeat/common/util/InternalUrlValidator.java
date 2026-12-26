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

import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.Collection;
import java.util.Locale;
import lombok.extern.slf4j.Slf4j;

/**
 * Validates user-configured outbound URLs to prevent SSRF to internal networks.
 * <p>
 * Checks performed:
 * <ul>
 *   <li>Scheme must be {@code http} or {@code https}</li>
 *   <li>Resolved host must not be loopback / link-local / site-local / ULA / reserved</li>
 *   <li>All resolved IPs are checked (DNS can return multiple addresses)</li>
 * </ul>
 * Used by webhook/notification handlers that issue server-side requests to
 * user-supplied URLs.
 * <p>
 * An administrator-controlled allowlist can explicitly permit hosts that resolve
 * to internal/private addresses (e.g. self-hosted notification endpoints), which
 * is required under the documented trusted-user model. Allowlisted hosts bypass
 * the address check without DNS resolution, so behaviour stays deterministic.
 */
@Slf4j
public final class InternalUrlValidator {

    private InternalUrlValidator() {
    }

    /**
     * Validate that the given URL does not target an internal or reserved network address.
     *
     * @param url the URL string to validate
     * @throws IllegalArgumentException if the URL is malformed or targets an internal address
     */
    public static void validate(String url) {
        validate(url, null);
    }

    /**
     * Validate that the given URL does not target an internal or reserved network address,
     * unless the host is explicitly allowlisted by an administrator.
     *
     * @param url          the URL string to validate
     * @param allowedHosts administrator-controlled allowlist of trusted hosts; supports
     *                     exact host names and {@code *.example.com} wildcard subdomains
     * @throws IllegalArgumentException if the URL is malformed or targets an internal address
     */
    public static void validate(String url, Collection<String> allowedHosts) {
        if (url == null || url.isBlank()) {
            throw new IllegalArgumentException("URL must not be null or blank");
        }
        URI uri;
        try {
            uri = new URI(url);
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("Invalid URL: " + e.getMessage(), e);
        }
        validate(uri, allowedHosts);
    }

    /**
     * Validate that the given URI does not target an internal or reserved network address.
     *
     * @param uri the URI to validate
     * @throws IllegalArgumentException if the URI is malformed or targets an internal address
     */
    public static void validate(URI uri) {
        validate(uri, null);
    }

    /**
     * Validate that the given URI does not target an internal or reserved network address,
     * unless the host is explicitly allowlisted by an administrator.
     *
     * @param uri          the URI to validate
     * @param allowedHosts administrator-controlled allowlist of trusted hosts; supports
     *                     exact host names and {@code *.example.com} wildcard subdomains
     * @throws IllegalArgumentException if the URI is malformed or targets an internal address
     */
    public static void validate(URI uri, Collection<String> allowedHosts) {
        if (uri == null) {
            throw new IllegalArgumentException("URI must not be null");
        }

        // 1. Scheme check
        String scheme = uri.getScheme();
        if (scheme == null || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
            throw new IllegalArgumentException("URL scheme must be http or https, got: " + scheme);
        }

        // 2. Host check
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("URL host must not be null or empty");
        }

        // 2.1 Allowlist: explicitly trusted hosts (e.g. self-hosted internal notification
        // endpoints) bypass the address check without DNS resolution.
        if (isAllowedHost(host, allowedHosts)) {
            log.debug("Allowed host {} via configured allowlist", host);
            return;
        }

        // 3. Resolve and check all IPs
        try {
            InetAddress[] addresses = InetAddress.getAllByName(host);
            for (InetAddress address : addresses) {
                if (isInternalOrReserved(address)) {
                    log.warn("Blocked outbound request to internal/reserved address: {} ({})",
                            host, address.getHostAddress());
                    throw new IllegalArgumentException(
                            "URL resolves to an internal or reserved address: " + address.getHostAddress());
                }
            }
        } catch (UnknownHostException e) {
            // Fail closed: if we can't resolve, we can't verify safety
            throw new IllegalArgumentException("Unable to resolve host: " + host, e);
        }
    }

    /**
     * Check whether the host matches the administrator-configured allowlist.
     * Supports exact host names and {@code *.example.com} wildcard subdomains.
     */
    private static boolean isAllowedHost(String host, Collection<String> allowedHosts) {
        if (allowedHosts == null || allowedHosts.isEmpty()) {
            return false;
        }
        String normalized = host.toLowerCase(Locale.ROOT);
        for (String allowed : allowedHosts) {
            if (allowed == null) {
                continue;
            }
            String entry = allowed.trim().toLowerCase(Locale.ROOT);
            if (entry.isEmpty()) {
                continue;
            }
            if (entry.startsWith("*.")) {
                // *.example.com matches sub.example.com but not example.com itself;
                // ignore degenerate "*." entries that would match every trailing-dot host
                if (entry.length() > 2 && normalized.endsWith(entry.substring(1))) {
                    return true;
                }
            } else if (normalized.equals(entry)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Check whether an InetAddress is an internal, loopback, link-local, site-local,
     * ULA, or reserved address that should not be contacted by user-configured webhooks.
     */
    private static boolean isInternalOrReserved(InetAddress address) {
        // Built-in checks cover loopback, link-local, site-local, any-local, multicast
        if (address.isLoopbackAddress()
                || address.isLinkLocalAddress()
                || address.isSiteLocalAddress()
                || address.isAnyLocalAddress()
                || address.isMulticastAddress()) {
            return true;
        }

        byte[] addr = address.getAddress();

        // IPv4 additional checks
        if (addr.length == 4) {
            int first = addr[0] & 0xFF;
            // 0.0.0.0/8 "this network" (RFC 1122) — isAnyLocalAddress only matches 0.0.0.0
            if (first == 0) {
                return true;
            }
            // 240.0.0.0/4 reserved (includes 255.255.255.255 broadcast)
            if (first >= 240) {
                return true;
            }
            // 100.64.0.0/10 Carrier-Grade NAT (shared address space)
            if (first == 100) {
                int second = addr[1] & 0xFF;
                if (second >= 64 && second <= 127) {
                    return true;
                }
            }
            // 198.18.0.0/15 benchmarking (RFC 2544)
            if (first == 198) {
                int second = addr[1] & 0xFF;
                if (second == 18 || second == 19) {
                    return true;
                }
            }
            // 192.0.0.0/24 IETF Protocol Assignments
            if (first == 192 && (addr[1] & 0xFF) == 0 && (addr[2] & 0xFF) == 0) {
                return true;
            }
            // 192.0.2.0/24 TEST-NET-1 (documentation)
            if (first == 192 && (addr[1] & 0xFF) == 0 && (addr[2] & 0xFF) == 2) {
                return true;
            }
            // 198.51.100.0/24 TEST-NET-2 (documentation)
            if (first == 198 && (addr[1] & 0xFF) == 51 && (addr[2] & 0xFF) == 100) {
                return true;
            }
            // 203.0.113.0/24 TEST-NET-3 (documentation)
            if (first == 203 && (addr[1] & 0xFF) == 0 && (addr[2] & 0xFF) == 113) {
                return true;
            }
        }

        // IPv6 additional checks
        if (addr.length == 16) {
            int first = addr[0] & 0xFF;
            // fc00::/7 Unique Local Address (ULA) — isSiteLocalAddress does NOT cover this
            if ((first & 0xFE) == 0xFC) {
                return true;
            }
            // 2001:db8::/32 documentation prefix
            if (first == 0x20 && (addr[1] & 0xFF) == 0x01
                    && (addr[2] & 0xFF) == 0x0D && (addr[3] & 0xFF) == 0xB8) {
                return true;
            }
            // ::/96 deprecated IPv4-compatible IPv6 (not unwrapped by InetAddress)
            if (isAllZero(addr, 0, 12)) {
                return true;
            }
            // 64:ff9b::/96 NAT64 well-known prefix (RFC 6052) and 64:ff9b:1::/48 local-use (RFC 8215)
            if (first == 0x00 && (addr[1] & 0xFF) == 0x64
                    && (addr[2] & 0xFF) == 0xFF && (addr[3] & 0xFF) == 0x9B) {
                if ((addr[4] & 0xFF) == 0x00 && (addr[5] & 0xFF) == 0x01) {
                    return true;
                }
                if (isAllZero(addr, 4, 12) && isEmbeddedIpv4Internal(addr, 12)) {
                    return true;
                }
            }
            // 2002::/16 6to4 (RFC 3056) embeds an IPv4 address in bytes 2..5
            if (first == 0x20 && (addr[1] & 0xFF) == 0x02 && isEmbeddedIpv4Internal(addr, 2)) {
                return true;
            }
        }

        return false;
    }

    private static boolean isAllZero(byte[] addr, int fromInclusive, int toExclusive) {
        for (int i = fromInclusive; i < toExclusive; i++) {
            if (addr[i] != 0) {
                return false;
            }
        }
        return true;
    }

    private static boolean isEmbeddedIpv4Internal(byte[] ipv6Addr, int offset) {
        byte[] ipv4 = new byte[] {
            ipv6Addr[offset], ipv6Addr[offset + 1], ipv6Addr[offset + 2], ipv6Addr[offset + 3]
        };
        try {
            return isInternalOrReserved(InetAddress.getByAddress(ipv4));
        } catch (UnknownHostException e) {
            return true;
        }
    }
}
