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

import com.google.gson.JsonObject;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Private policy and intent receipts; neither policy acknowledgement nor cancellation means navigation completed. */
@com.fasterxml.jackson.annotation.JsonIgnoreType
public record BrowserDomainReply(String status, Binding binding, Capability capability, List<Intent> intents,
                                 BrowserTargetPolicy.RootReceipt rootAdmission, List<BrowserTargetPolicy.Observation> observations) {
    static final long MAX_SAFE_INTEGER = 9_007_199_254_740_991L;
    private static final Set<String> ERRORS = Set.of("DOMAIN_UNVERIFIED", "DOMAIN_INVALID", "DOMAIN_STALE", "DOMAIN_EXPIRED",
            "DOMAIN_CLOSED", "DOMAIN_APPLY_FAILED", "DOMAIN_UNSUPPORTED_CONTINUATION", "BROWSER_TARGET_AUTHORIZATION_REQUIRED",
            "BROWSER_TARGET_HARD_DENY", "BROWSER_TARGET_DNS_UNRESOLVED", "BROWSER_TARGET_LIMIT", "BROWSER_TARGET_WEBSOCKET_UNSUPPORTED",
            "BROWSER_TARGET_POLICY_CONFLICT", "BROWSER_TARGET_REALM_CHANGED");

    public BrowserDomainReply(String status, Binding binding, Capability capability, List<Intent> intents) {
        this(status, binding, capability, intents, null, List.of());
    }

    public BrowserDomainReply {
        intents = List.copyOf(intents);
        observations = List.copyOf(observations);
    }

    /** Server-owned generation and its original, non-renewable scope deadline. */
    public record Binding(String leaseId, String contextId, long deadline) {
        public Binding {
            uuid(leaseId);
            uuid(contextId);
            if (deadline <= 0 || deadline > MAX_SAFE_INTEGER) throw invalid();
        }

        @Override public String toString() { return "BrowserDomainBinding[redacted]"; }
    }

    /** Decimal strings preserve Java revision counters across JavaScript's number boundary. */
    public record Epoch(String bindingId, String permanent, String session) {
        public Epoch {
            uuid(bindingId);
            revision(permanent);
            revision(session);
        }

        @Override public String toString() { return "BrowserDomainEpoch[redacted]"; }
    }

    static final String LINUX_PROVIDER = "linux-managed-chromium";
    static final String CHROMIUM_PROXY_PROVIDER = "chromium-managed-proxy";

    /** VERIFIED is emitted only after prepared-owner and native policy acknowledgement checks. */
    public record Capability(String status, String mode, String provider, String generation, String networkPolicyFingerprint) {
        public Capability {
            if (status == null || !Set.of("VERIFIED", "UNVERIFIED").contains(status)
                    || mode == null || !Set.of("managed-origin-v1", BrowserTargetPolicy.PROTOCOL).contains(mode)
                    || !(LINUX_PROVIDER.equals(provider) || CHROMIUM_PROXY_PROVIDER.equals(provider) && BrowserTargetPolicy.PROTOCOL.equals(mode))) {
                throw invalid();
            }
            if ("VERIFIED".equals(status)) {
                uuid(generation);
                if (networkPolicyFingerprint == null || !networkPolicyFingerprint.matches("[a-f0-9]{64}")) throw invalid();
            } else if (generation != null || networkPolicyFingerprint != null) throw invalid();
        }

        boolean matches(String expectedProvider, boolean targetPolicy) {
            return provider.equals(expectedProvider) && (targetPolicy ? BrowserTargetPolicy.PROTOCOL : "managed-origin-v1").equals(mode);
        }

        @Override public String toString() { return "BrowserDomainCapability[status=" + status + "]"; }
    }

    /** Only a blocked navigation's canonical origin is retained; paths and query values are excluded. */
    public record Intent(String intentId, String origin, String navigation, long expiresAt,
                         BrowserTargetPolicy.Observation target, String eligibility) {
        public Intent(String intentId, String origin, String navigation, long expiresAt) {
            this(intentId, origin, navigation, expiresAt, null, null);
        }

        public Intent {
            uuid(intentId);
            origin = target == null ? canonicalOrigin(origin) : BrowserTargetPolicy.canonicalOrigin(origin);
            if (target == null && (navigation == null || !Set.of("TOP", "FRAME", "POPUP", "REDIRECT").contains(navigation)) || expiresAt <= 0
                    || expiresAt > MAX_SAFE_INTEGER) throw invalid();
            if (target != null && (!origin.equals(target.origin()) || expiresAt != target.expiresAt()
                    || !java.util.Objects.equals(navigation, target.navigation()) || "PUBLIC_RESOURCE".equals(target.kind())
                    || eligibility == null || !Set.of("APPROVABLE", "HARD_DENY", "UNRESOLVED").contains(eligibility)
                    || "APPROVABLE".equals(eligibility) && (target.addresses().isEmpty()
                        || "PRIVATE_RESOURCE".equals(target.kind()) && !target.privateNetwork()))) throw invalid();
        }

        @Override public String toString() { return "BrowserDomainIntent[redacted]"; }
    }

    static BrowserDomainReply parse(JsonObject value, String type, String id, Binding binding, Long sequence,
                                    String nonce, Epoch epoch) {
        return parse(value, type, id, binding, sequence, nonce, epoch, false);
    }

    static BrowserDomainReply parse(JsonObject value, String type, String id, Binding binding, Long sequence,
                                    String nonce, Epoch epoch, boolean continuationRequested) {
        ValidationStage stage = ValidationStage.ENVELOPE;
        try {
            if (value == null || !id.equals(string(value, "id")) || !type.equals(string(value, "kind"))
                    || !binding.equals(binding(object(value, "binding")))) throw invalid();
            if (value.has("errorCode")) {
                stage = ValidationStage.ERROR_ENVELOPE;
                if (!value.keySet().equals(Set.of("id", "kind", "binding", "errorCode"))) throw invalid();
                String code = string(value, "errorCode");
                if (!ERRORS.contains(code)) throw invalid();
                stage = ValidationStage.WORKER_ERROR_REPLY;
                throw new IllegalArgumentException(code);
            }
            stage = ValidationStage.CAPABILITY;
            Capability capability = capability(object(value, "capability"));
            boolean targetMode = BrowserTargetPolicy.PROTOCOL.equals(capability.mode());
            if ("domainPending".equals(type)) {
                stage = ValidationStage.PENDING_FIELDS;
                var fields = targetMode ? Set.of("id", "kind", "binding", "capability", "intents", "observations")
                        : Set.of("id", "kind", "binding", "capability", "intents");
                if (!value.keySet().equals(fields)
                        || !value.get("intents").isJsonArray() || value.getAsJsonArray("intents").size() > 32) throw invalid();
                var intents = new java.util.ArrayList<Intent>();
                var ids = new HashSet<String>();
                long now = System.currentTimeMillis();
                for (var item : value.getAsJsonArray("intents")) {
                    stage = ValidationStage.INTENT_OBSERVATION;
                    if (!item.isJsonObject()) throw invalid();
                    var data = item.getAsJsonObject();
                    final Intent intent;
                    if (targetMode) {
                        var observation = observation(data, true);
                        intent = new Intent(string(data, "intentId"), observation.origin(), observation.navigation(), observation.expiresAt(),
                                observation, string(data, "eligibility"));
                    } else {
                        if (!data.keySet().equals(Set.of("intentId", "origin", "navigation", "expiresAt"))) throw invalid();
                        intent = new Intent(string(data, "intentId"), string(data, "origin"), string(data, "navigation"), number(data, "expiresAt"));
                    }
                    stage = ValidationStage.INTENT_ID;
                    if (!ids.add(intent.intentId())) throw invalid();
                    stage = ValidationStage.INTENT_LEASE_TIME;
                    if (intent.expiresAt() > binding.deadline() || intent.expiresAt() > now + 60_000) throw invalid();
                    // A valid intent can expire in transit; it cannot extend or invalidate the owner's lease.
                    if (intent.expiresAt() > now) intents.add(intent);
                }
                stage = ValidationStage.PENDING_CAPABILITY;
                if (!intents.isEmpty() && !"VERIFIED".equals(capability.status())) throw invalid();
                stage = ValidationStage.OBSERVATIONS;
                var observations = new java.util.ArrayList<BrowserTargetPolicy.Observation>();
                if (targetMode) {
                    if (!value.get("observations").isJsonArray() || value.getAsJsonArray("observations").size() > 128) throw invalid();
                    for (var item : value.getAsJsonArray("observations")) {
                        if (!item.isJsonObject()) throw invalid();
                        var observed = observation(item.getAsJsonObject(), false);
                        if (observed.expiresAt() > binding.deadline()) throw invalid();
                        observations.add(observed);
                    }
                }
                return new BrowserDomainReply("OBSERVED", binding, capability, intents, null, observations);
            }
            stage = ValidationStage.MUTATION_REPLY;
            var fields = new HashSet<>(Set.of("id", "kind", "binding", "seq", "nonce", "epoch", "status", "capability"));
            boolean rootReceipt = targetMode && "domainBootstrap".equals(type);
            if (rootReceipt) fields.add("rootAdmission");
            if (!value.keySet().equals(fields)
                    || sequence == null || sequence != number(value, "seq") || !nonce.equals(string(value, "nonce"))
                    || !epoch.equals(epoch(object(value, "epoch")))) throw invalid();
            String status = string(value, "status");
            boolean cancelled = continuationRequested && "domainApply".equals(type) && Set.of("SYNCED", "STALE_INTENT").contains(status);
            boolean verified = "VERIFIED".equals(capability.status());
            if (!(verified && ("APPLIED".equals(status) || cancelled) || !verified && "UNVERIFIED".equals(status))) throw invalid();
            return new BrowserDomainReply(status, binding, capability, List.of(), rootReceipt ? rootReceipt(object(value, "rootAdmission")) : null, List.of());
        } catch (IllegalArgumentException rejected) {
            // Retain the existing failure contract, never attach payloads or the original exception.
            if (rejected.getMessage() != null && (ERRORS.contains(rejected.getMessage())
                    || "BROWSER_TARGET_POLICY_INVALID".equals(rejected.getMessage()))) {
                throw new ValidationFailure(rejected.getMessage(), stage);
            }
            throw rejected;
        }
    }

    enum ValidationStage {
        ENVELOPE, ERROR_ENVELOPE, WORKER_ERROR_REPLY, CAPABILITY, PENDING_FIELDS,
        INTENT_OBSERVATION, INTENT_ID, INTENT_LEASE_TIME, PENDING_CAPABILITY, OBSERVATIONS, MUTATION_REPLY
    }

    static final class ValidationFailure extends IllegalArgumentException {
        private final ValidationStage stage;

        private ValidationFailure(String code, ValidationStage stage) {
            super(code);
            this.stage = stage;
        }

        String diagnostic() {
            return "DOMAIN_REPLY_" + stage.name();
        }
    }

    private static BrowserTargetPolicy.RootReceipt rootReceipt(JsonObject value) {
        if (!value.keySet().equals(Set.of("origin", "addresses", "port", "addressSetFingerprint", "generation", "revision", "private"))) throw invalid();
        return new BrowserTargetPolicy.RootReceipt(string(value, "origin"), addresses(value), port(value),
                string(value, "addressSetFingerprint"), string(value, "generation"), string(value, "revision"), bool(value, "private"));
    }

    private static BrowserTargetPolicy.Observation observation(JsonObject value, boolean pending) {
        var fields = new HashSet<>(Set.of("origin", "kind", "navigation", "resourceType", "addresses", "port", "addressSetFingerprint",
                "generation", "observedAt", "expiresAt", "private"));
        if (pending) {
            fields.add("intentId");
            fields.add("eligibility");
        }
        if (!value.keySet().equals(fields)) throw invalid();
        return new BrowserTargetPolicy.Observation(string(value, "origin"), string(value, "kind"), nullable(value, "navigation"),
                nullable(value, "resourceType"), addresses(value), port(value), string(value, "addressSetFingerprint"),
                string(value, "generation"), number(value, "observedAt"), number(value, "expiresAt"), bool(value, "private"));
    }

    private static List<String> addresses(JsonObject value) {
        if (!value.has("addresses") || !value.get("addresses").isJsonArray()
                || value.getAsJsonArray("addresses").size() > BrowserTargetPolicy.ADDRESS_LIMIT) throw invalid();
        var result = new java.util.ArrayList<String>();
        for (var item : value.getAsJsonArray("addresses")) {
            if (!item.isJsonPrimitive() || !item.getAsJsonPrimitive().isString()) throw invalid();
            result.add(item.getAsString());
        }
        return result;
    }

    private static String nullable(JsonObject value, String key) { return value.get(key).isJsonNull() ? null : string(value, key); }

    private static int port(JsonObject value) {
        long port = number(value, "port");
        if (port < 1 || port > 65535) throw invalid();
        return (int) port;
    }

    private static boolean bool(JsonObject value, String key) {
        if (!value.get(key).isJsonPrimitive() || !value.getAsJsonPrimitive(key).isBoolean()) throw invalid();
        return value.get(key).getAsBoolean();
    }

    /** Permission identity only: one legal DNS root dot is an alias; target URLs remain untouched. */
    public static String canonicalOrigin(String origin) {
        try {
            if (origin == null || origin.length() > 512 || origin.chars().anyMatch(value -> value <= 32 || value > 126)
                    || origin.indexOf('%') >= 0 || origin.indexOf('\\') >= 0) throw invalid();
            URI uri = new URI(origin);
            if (uri.getScheme() == null || !Set.of("http", "https").contains(uri.getScheme()) || uri.getHost() == null || uri.getRawUserInfo() != null
                    || uri.getRawQuery() != null || uri.getRawFragment() != null || !uri.getRawPath().isEmpty()
                    || uri.getPort() < 1 || uri.getPort() > 65535) throw invalid();
            String host = uri.getHost().toLowerCase(Locale.ROOT);
            if (!uri.getRawAuthority().equals(host + ":" + uri.getPort())) throw invalid();
            if (host.startsWith("[")) {
                var address = InetAddress.ofLiteral(host.substring(1, host.length() - 1));
                if (!(address instanceof Inet6Address)) throw invalid();
                host = "[" + address.getHostAddress() + "]";
            } else {
                String labels = host.endsWith(".") ? host.substring(0, host.length() - 1) : host;
                if (labels.isEmpty() || labels.length() > 253) throw invalid();
                for (String label : labels.split("\\.", -1)) {
                    if (!label.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) throw invalid();
                }
                if (labels.matches("(?i)(?:.*\\.)?(?:[0-9]+|0x[0-9a-f]*)")) {
                    String[] octets = labels.split("\\.", -1);
                    if (octets.length != 4) throw invalid();
                    for (String octet : octets) {
                        if (!octet.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(octet) > 255) throw invalid();
                    }
                }
                host = labels;
            }
            return uri.getScheme() + "://" + host + ":" + uri.getPort();
        } catch (java.net.URISyntaxException | IllegalArgumentException failure) {
            throw invalid();
        }
    }

    private static Binding binding(JsonObject value) {
        if (!value.keySet().equals(Set.of("leaseId", "contextId", "deadline"))) throw invalid();
        return new Binding(string(value, "leaseId"), string(value, "contextId"), number(value, "deadline"));
    }

    private static Epoch epoch(JsonObject value) {
        if (!value.keySet().equals(Set.of("bindingId", "permanent", "session"))) throw invalid();
        return new Epoch(string(value, "bindingId"), string(value, "permanent"), string(value, "session"));
    }

    private static Capability capability(JsonObject value) {
        if (!value.keySet().equals(Set.of("status", "mode", "provider", "generation", "networkPolicyFingerprint"))) throw invalid();
        return new Capability(string(value, "status"), string(value, "mode"), string(value, "provider"),
                value.get("generation").isJsonNull() ? null : string(value, "generation"),
                value.get("networkPolicyFingerprint").isJsonNull() ? null : string(value, "networkPolicyFingerprint"));
    }

    private static JsonObject object(JsonObject value, String key) {
        if (!value.has(key) || !value.get(key).isJsonObject()) throw invalid();
        return value.getAsJsonObject(key);
    }

    private static String string(JsonObject value, String key) {
        if (!value.has(key) || !value.get(key).isJsonPrimitive() || !value.getAsJsonPrimitive(key).isString()) throw invalid();
        return value.get(key).getAsString();
    }

    private static long number(JsonObject value, String key) {
        if (!value.has(key) || !value.get(key).isJsonPrimitive() || !value.getAsJsonPrimitive(key).isNumber()) throw invalid();
        try { return value.get(key).getAsBigDecimal().longValueExact(); }
        catch (ArithmeticException failure) { throw invalid(); }
    }

    static void uuid(String value) {
        if (value == null || !value.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")) throw invalid();
    }

    private static void revision(String value) {
        if (value == null || !value.matches("0|[1-9][0-9]{0,18}")) throw invalid();
        try { Long.parseLong(value); }
        catch (NumberFormatException failure) { throw invalid(); }
    }

    static IllegalArgumentException invalid() { return new IllegalArgumentException("DOMAIN_INVALID"); }

    @Override public String toString() { return "BrowserDomainReply[status=" + status + "]"; }
}
