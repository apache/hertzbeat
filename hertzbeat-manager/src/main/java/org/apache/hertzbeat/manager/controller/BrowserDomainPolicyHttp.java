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

package org.apache.hertzbeat.manager.controller;

import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import java.io.IOException;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Public origin-only management schemas. Private owner, context and executor identities never appear here. */
public final class BrowserDomainPolicyHttp {
    public static final String CLIENT_HEADER = "X-HertzBeat-Recording-Client";

    private BrowserDomainPolicyHttp() { }

    /** Bounds bytes before decoding or parsing, including chunked requests and misleading Content-Length headers. */
    public static String body(HttpServletRequest request) {
        final int limit = 8192;
        if (request.getContentLengthLong() > limit) throw oversized();
        try {
            byte[] bytes = request.getInputStream().readNBytes(limit + 1);
            if (bytes.length > limit) throw oversized();
            return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
        } catch (IOException failure) {
            throw invalid();
        }
    }

    private static ResponseStatusException oversized() {
        return new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE, "BROWSER_DOMAIN_REQUEST_TOO_LARGE");
    }

    /** Current session capability, fixed expiry and public pending metadata. */
    public record PendingView(String status, BrowserDomainPolicy.Capability capability, String code, long expiresAt,
                              String policyRevision, List<RequestView> pending) {
        public PendingView(String status, BrowserDomainPolicy.Capability capability, String code, long expiresAt,
                long policyRevision, List<RequestView> pending) {
            this(status, capability, code, expiresAt, Long.toString(policyRevision), pending);
        }

        public PendingView { pending = List.copyOf(pending); }
    }

    /** One server-observed navigation origin, without target paths or page content. */
    public record RequestView(String requestId, String targetId, String origin, String kind, String navigation, String resourceType,
                              List<String> addresses, int port, String addressSetFingerprint, String executorZone, String eligibility,
                              long expiresAt, boolean canPersist) {
        public RequestView(String requestId, String origin, BrowserDomainPolicy.Navigation kind, long expiresAt) {
            this(requestId, null, origin, kind.name(), kind.name(), null, List.of(), java.net.URI.create(origin).getPort(), null, null,
                    "APPROVABLE", expiresAt, false);
        }

        public RequestView { addresses = List.copyOf(addresses); }

        @Override public String toString() { return "BrowserDomainRequest[redacted]"; }
    }

    /** Effective policy result; a client choice cannot override a hard denial. */
    public record DecisionView(BrowserDomainPolicy.Outcome outcome, String code, String policyRevision, String authorizationState) {
        public DecisionView(BrowserDomainPolicy.Outcome outcome, String code) { this(outcome, code, "0", "APPLIED"); }
    }

    /** Session-only choice; identity and origin come from the server binding and pending request. */
    public record DecisionInput(BrowserDomainPolicy.Decision decision, BrowserTargetScopeService.Choice choice, String expectedPolicyRevision) {
        public DecisionInput(BrowserDomainPolicy.Decision decision) {
            this(decision, decision == BrowserDomainPolicy.Decision.ALLOW ? BrowserTargetScopeService.Choice.SESSION_ALLOW
                    : BrowserTargetScopeService.Choice.DENY_RUN, null);
        }
    }

    /** Permanent origin rule guarded by the exact prior revision. */
    public record RuleWrite(String origin, BrowserDomainPolicy.Decision decision, Long expectedRevision) {
        @Override public String toString() { return "BrowserDomainRuleWrite[redacted]"; }
    }

    /** Removes one rule while preserving the durable policy epoch row. */
    public record RuleDelete(String origin, Long expectedRevision) {
        @Override public String toString() { return "BrowserDomainRuleDelete[redacted]"; }
    }

    public static DecisionInput decision(String json) {
        try {
            var fields = fields(json, Set.of("choice", "expectedPolicyRevision"));
            var choice = BrowserTargetScopeService.Choice.valueOf(text(fields, "choice"));
            String revision = text(fields, "expectedPolicyRevision");
            BrowserTargetPolicy.decimal(revision);
            return new DecisionInput(null, choice, revision);
        } catch (IllegalArgumentException legacy) {
            // Legacy callers retain session-only semantics and cannot create a durable authorization.
        }
        var fields = fields(json, Set.of("decision"));
        return new DecisionInput(decision(fields));
    }

    public static RuleWrite write(String json) {
        var fields = fields(json, Set.of("origin", "decision", "expectedRevision"));
        return new RuleWrite(text(fields, "origin"), decision(fields), revision(fields));
    }

    public static RuleDelete delete(String json) {
        var fields = fields(json, Set.of("origin", "expectedRevision"));
        return new RuleDelete(text(fields, "origin"), revision(fields));
    }

    /** Exact-rule revocation guarded by the current policy revision. */
    public record DirectRevoke(String origin, String ruleId, String expectedPolicyRevision) { }

    public static String directReview(String json) {
        return BrowserTargetPolicy.canonicalOrigin(text(fields(json, Set.of("origin")), "origin"));
    }

    public static DirectRevoke directRevoke(String json) {
        var values = fields(json, Set.of("origin", "ruleId", "expectedPolicyRevision"));
        String revision = text(values, "expectedPolicyRevision");
        BrowserTargetPolicy.decimal(revision);
        return new DirectRevoke(BrowserTargetPolicy.canonicalOrigin(text(values, "origin")), text(values, "ruleId"), revision);
    }

    private static Map<String, Field> fields(String json, Set<String> expected) {
        if (json == null || json.length() > 8192) throw invalid();
        try (var reader = new JsonReader(new StringReader(json))) {
            reader.setLenient(false);
            reader.beginObject();
            var values = new HashMap<String, Field>();
            while (reader.hasNext()) {
                String name = reader.nextName();
                if (!expected.contains(name) || values.containsKey(name)) throw invalid();
                JsonToken type = reader.peek();
                if (type != JsonToken.STRING && type != JsonToken.NUMBER) throw invalid();
                values.put(name, new Field(reader.nextString(), type == JsonToken.STRING));
            }
            reader.endObject();
            if (reader.peek() != JsonToken.END_DOCUMENT || !values.keySet().equals(expected)) throw invalid();
            return values;
        } catch (IOException | RuntimeException failure) {
            throw invalid();
        }
    }

    private static String text(Map<String, Field> values, String name) {
        Field field = values.get(name);
        if (!field.string()) throw invalid();
        return field.value();
    }

    private static BrowserDomainPolicy.Decision decision(Map<String, Field> values) {
        try { return BrowserDomainPolicy.Decision.valueOf(text(values, "decision")); }
        catch (IllegalArgumentException invalid) { throw invalid(); }
    }

    private static long revision(Map<String, Field> values) {
        Field field = values.get("expectedRevision");
        try {
            if (field.string() || !field.value().matches("0|[1-9][0-9]{0,18}")) throw invalid();
            return Long.parseLong(field.value());
        } catch (IllegalArgumentException invalid) { throw invalid(); }
    }

    private record Field(String value, boolean string) {
        @Override public String toString() { return "BrowserDomainInput[redacted]"; }
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("BROWSER_DOMAIN_REQUEST_INVALID"); }
}
