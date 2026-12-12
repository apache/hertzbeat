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

package org.apache.hertzbeat.collector.runtime.browser;

import com.google.gson.Gson;
import com.google.gson.annotations.SerializedName;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;

/** Private target authority supplied by Manager admission, independently of workflow parameters. */
@com.fasterxml.jackson.annotation.JsonIgnoreType
public record BrowserTargetPolicy(String protocol, Binding binding, List<Grant> grants, String realmFingerprint) {
    public static final String PROTOCOL = "managed-target-v1";
    public static final int ADDRESS_LIMIT = 32;
    public static final int GRANT_LIMIT = 64;
    public static final int DENIAL_LIMIT = 512;

    public static boolean isFailureCode(String code) {
        return code != null && Set.of("BROWSER_TARGET_AUTHORIZATION_REQUIRED", "BROWSER_TARGET_HARD_DENY", "BROWSER_TARGET_DNS_UNRESOLVED", "BROWSER_TARGET_LIMIT",
                "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED", "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED").contains(code);
    }

    public BrowserTargetPolicy(Binding binding, List<Grant> grants) { this(PROTOCOL, binding, grants, null); }

    public BrowserTargetPolicy(String protocol, Binding binding, List<Grant> grants) { this(protocol, binding, grants, null); }

    public BrowserTargetPolicy {
        if (!PROTOCOL.equals(protocol) || binding == null || grants == null || grants.size() > GRANT_LIMIT) throw invalid();
        grants = List.copyOf(grants);
        if (grants.stream().map(Grant::origin).distinct().count() != grants.size()) throw invalid();
        if (realmFingerprint != null && !realmFingerprint.matches("[a-f0-9]{64}")) throw invalid();
    }

    /** Captured owner and target identity, never inferred from public graph parameters. */
    public record Binding(String principal, String workspace, String rootFlowId, String targetId, String collectorZone,
                          String browserSessionId, String revision, long expiresAt) {
        public Binding {
            text(principal, 256, false);
            text(workspace, 256, true);
            text(rootFlowId, 200, false);
            text(targetId, 200, false);
            text(collectorZone, 200, false);
            BrowserDomainReply.uuid(browserSessionId);
            decimal(revision);
            if (expiresAt <= 0 || expiresAt > BrowserDomainReply.MAX_SAFE_INTEGER) throw invalid();
        }

        @Override public String toString() { return "BrowserTargetBinding[redacted]"; }
    }

    /** Permission identity includes the origin port and an exact set of literal destinations. */
    public record Grant(String origin, List<String> addresses, @SerializedName("private") boolean privateNetwork) {
        public Grant {
            origin = canonicalOrigin(origin);
            addresses = BrowserTargetPolicy.addresses(addresses);
            if (addresses.isEmpty()) throw invalid();
        }

        @Override public String toString() { return "BrowserTargetGrant[redacted]"; }
    }

    /** Explicit restrictions apply even when another purpose still retains transport permission. */
    public record Denial(String origin, String kind) {
        public Denial {
            origin = canonicalOrigin(origin);
            if (kind == null || !Set.of("DOCUMENT", "PRIVATE_RESOURCE").contains(kind)) throw invalid();
        }

        @Override public String toString() { return "BrowserTargetDenial[redacted]"; }
    }

    /** First-root provenance comes from an authenticated start or reviewed Flow admission. */
    public record RootAdmission(String origin, String source) {
        public RootAdmission {
            origin = canonicalOrigin(origin);
            if (source == null || !Set.of("EXPLICIT_USER_START", "REVIEWED_FLOW").contains(source)) throw invalid();
        }

        @Override public String toString() { return "BrowserRootAdmission[redacted]"; }
    }

    /** Native first-root receipt pins the executor's actual address set before navigation. */
    public record RootReceipt(String origin, List<String> addresses, int port, String addressSetFingerprint,
                              String generation, String revision, @SerializedName("private") boolean privateNetwork) {
        public RootReceipt(String origin, List<String> addresses, int port, String fingerprint, String generation, String revision) {
            this(origin, addresses, port, fingerprint, generation, revision, false);
        }

        public RootReceipt {
            origin = canonicalOrigin(origin);
            addresses = BrowserTargetPolicy.addresses(addresses);
            if (addresses.isEmpty() || URI.create(origin).getPort() != port
                    || !fingerprint(addresses).equals(addressSetFingerprint)) throw invalid();
            BrowserDomainReply.uuid(generation);
            decimal(revision);
        }

        @Override public String toString() { return "BrowserRootReceipt[redacted]"; }
    }

    /** Safe executor observations carry no request URL, authentication material or page content. */
    public record Observation(String origin, String kind, String navigation, String resourceType, List<String> addresses,
                              int port, String addressSetFingerprint, String generation, long observedAt, long expiresAt,
                              @SerializedName("private") boolean privateNetwork) {
        public Observation {
            origin = canonicalOrigin(origin);
            if (kind == null || !Set.of("DOCUMENT", "PUBLIC_RESOURCE", "PRIVATE_RESOURCE").contains(kind)) throw invalid();
            if ("DOCUMENT".equals(kind)) {
                if (navigation == null || !Set.of("TOP", "FRAME", "POPUP", "REDIRECT").contains(navigation)) throw invalid();
            } else if (navigation != null) throw invalid();
            if (resourceType != null && !Set.of("document", "stylesheet", "image", "media", "font", "script", "texttrack",
                    "xhr", "fetch", "eventsource", "websocket", "manifest", "other").contains(resourceType)) throw invalid();
            addresses = BrowserTargetPolicy.addresses(addresses);
            if (port != URI.create(origin).getPort() || !fingerprint(addresses).equals(addressSetFingerprint)
                    || observedAt <= 0 || expiresAt < observedAt || expiresAt > BrowserDomainReply.MAX_SAFE_INTEGER
                    || "PUBLIC_RESOURCE".equals(kind) && privateNetwork) throw invalid();
            BrowserDomainReply.uuid(generation);
        }

        @Override public String toString() { return "BrowserTargetObservation[redacted]"; }
    }

    public static List<String> addresses(List<String> values) {
        if (values == null || values.size() > ADDRESS_LIMIT) throw invalid();
        var result = new ArrayList<String>();
        for (String value : values) result.add(canonicalAddress(value));
        if (new HashSet<>(result).size() != result.size()) throw invalid();
        result.sort(String::compareTo);
        return List.copyOf(result);
    }

    /** Target mode uses WHATWG/Go origin spelling; legacy origin-v1 retains its existing expanded IPv6 contract. */
    public static String canonicalOrigin(String value) {
        try {
            var uri = URI.create(value);
            if (!uri.getRawPath().isEmpty() || uri.getRawQuery() != null || uri.getRawFragment() != null || uri.getPort() < 1) throw invalid();
            return originFromUrl(value);
        } catch (RuntimeException rejected) { throw invalid(); }
    }

    /** Extracts only scheme, host and effective port, without DNS or retaining URL query/path data. */
    public static String originFromUrl(String value) {
        try {
            var uri = URI.create(value);
            if (uri.getHost() == null || uri.getRawUserInfo() != null || uri.getScheme() == null) throw invalid();
            String scheme = uri.getScheme().toLowerCase(java.util.Locale.ROOT);
            int port = uri.getPort() < 0 ? "https".equals(scheme) ? 443 : 80 : uri.getPort();
            String normalized = BrowserDomainReply.canonicalOrigin(scheme + "://" + uri.getHost().toLowerCase(java.util.Locale.ROOT) + ":" + port);
            var canonical = URI.create(normalized);
            String host = canonical.getHost();
            if (host.startsWith("[")) host = "[" + canonicalAddress(host.substring(1, host.length() - 1)) + "]";
            return scheme + "://" + host + ":" + canonical.getPort();
        } catch (RuntimeException rejected) { throw invalid(); }
    }

    public static String fingerprint(List<String> addresses) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(new Gson().toJson(addresses(addresses)).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("SHA256_UNAVAILABLE");
        }
    }

    /** Literal parsing never consults host DNS, and RFC5952 spelling matches the native address-set hash. */
    public static String canonicalAddress(String value) {
        if (value == null || value.length() > 45 || value.indexOf('%') >= 0 || value.indexOf('[') >= 0) throw invalid();
        final InetAddress address;
        try { address = InetAddress.ofLiteral(value); }
        catch (IllegalArgumentException invalid) { throw invalid(); }
        if (address instanceof Inet4Address) return address.getHostAddress();
        byte[] bytes = address.getAddress();
        int[] groups = new int[8];
        for (int index = 0; index < groups.length; index++) {
            groups[index] = (bytes[index * 2] & 255) * 256 + (bytes[index * 2 + 1] & 255);
        }
        int bestStart = -1;
        int bestLength = 1;
        for (int index = 0; index < groups.length;) {
            if (groups[index] != 0) {
                index++;
                continue;
            }
            int start = index;
            while (index < groups.length && groups[index] == 0) index++;
            if (index - start > bestLength) {
                bestStart = start;
                bestLength = index - start;
            }
        }
        var result = new StringBuilder();
        for (int index = 0; index < groups.length;) {
            if (index == bestStart) {
                result.append("::");
                index += bestLength;
            } else {
                if (!result.isEmpty() && result.charAt(result.length() - 1) != ':') result.append(':');
                result.append(Integer.toHexString(groups[index++]));
            }
        }
        return result.toString();
    }

    public static void decimal(String value) {
        if (value == null || !value.matches("0|[1-9][0-9]{0,18}")) throw invalid();
        try { Long.parseLong(value); }
        catch (NumberFormatException invalid) { throw invalid(); }
    }

    private static void text(String value, int limit, boolean empty) {
        if (value == null || !empty && value.isBlank() || value.length() > limit || value.chars().anyMatch(Character::isISOControl)) throw invalid();
    }

    public static IllegalArgumentException invalid() { return new IllegalArgumentException("BROWSER_TARGET_POLICY_INVALID"); }

    @Override public String toString() { return "BrowserTargetPolicy[redacted]"; }
}
