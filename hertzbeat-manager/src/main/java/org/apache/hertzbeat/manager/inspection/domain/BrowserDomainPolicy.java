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

package org.apache.hertzbeat.manager.inspection.domain;

import java.util.Map;
import java.util.List;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;

/** Origin-only policy contracts. Browser bindings are supplied by a trusted runtime adapter. */
public final class BrowserDomainPolicy {
    private BrowserDomainPolicy() { }

    /** Explicit approval or restriction. */
    public enum Decision { ALLOW, DENY }

    /** Legacy document kinds plus target-mode private-resource projections. */
    public enum Navigation { TOP, FRAME, POPUP, REDIRECT, RESOURCE }

    /** A document-navigation allow still requires freshness checking and acknowledged native policy. */
    public enum Outcome { ALLOW, DENY, PENDING }

    /** Verified fixed network boundary plus native document-navigation policy capability. */
    public enum Capability { VERIFIED, UNVERIFIED, HARD_DENY }

    /** Exact workspace and collector partition for durable permanent rules. */
    public record Partition(String workspace, String collector) {
        public Partition {
            workspace = workspace == null ? "" : workspace;
            if (workspace.length() > 256 || workspace.chars().anyMatch(Character::isISOControl)
                    || workspace.codePoints().anyMatch(value -> value >= Character.MIN_SURROGATE && value <= Character.MAX_SURROGATE)
                    || collector == null || !collector.matches("[A-Za-z0-9_-]{1,200}")) {
                throw failure("BROWSER_DOMAIN_BINDING_INVALID");
            }
        }

        @Override public String toString() { return "DomainPartition[redacted]"; }
    }

    /** Context identity and deadline remain fixed across viewer reconnects and change on restart or ownership transfer. */
    public record Session(String runId, String scope, String contextId, String collector, long expiresAt) {
        public Session {
            if (runId == null || !runId.matches("[A-Za-z0-9_-]{1,200}") || scope == null
                    || !scope.matches("[A-Za-z0-9:_-]{1,200}") || contextId == null
                    || !contextId.matches("[A-Za-z0-9_-]{1,128}") || collector == null
                    || !collector.matches("[A-Za-z0-9_-]{1,200}") || expiresAt <= 0) {
                throw failure("BROWSER_DOMAIN_BINDING_INVALID");
            }
        }

        @Override public String toString() { return "DomainSession[redacted]"; }
    }

    /** Immutable origin-only rules and their durable policy epoch. */
    public record Rules(long revision, Map<String, Decision> origins) {
        public Rules { origins = Map.copyOf(origins); }

        @Override public String toString() { return "DomainRules[revision=" + revision + ", count=" + origins.size() + "]"; }
    }

    /** Server-created approval request; no target paths, query values, tokens or page content. */
    public record Pending(String requestId, String origin, Navigation navigation, long expiresAt) {
        @Override public String toString() { return "DomainPending[redacted]"; }
    }

    /** Authorized pending projection and the current durable policy revision. */
    public record PendingState(long policyRevision, List<Pending> pending) {
        public PendingState { pending = List.copyOf(pending); }
    }

    /** Binds both revision counters to one in-memory session generation. */
    public record Epoch(String bindingId, long permanent, long session) { }

    /** Private authoritative document-navigation snapshot, never returned by management controllers. */
    @com.fasterxml.jackson.annotation.JsonIgnoreType
    public record Snapshot(Epoch epoch, List<String> allowlist, BrowserTargetPolicy targetPolicy,
                           List<BrowserTargetPolicy.Grant> documentGrants, List<BrowserTargetPolicy.Denial> denials) {
        public Snapshot(Epoch epoch, List<String> allowlist) { this(epoch, allowlist, null, List.of(), List.of()); }

        public Snapshot(Epoch epoch, List<String> allowlist, BrowserTargetPolicy targetPolicy, List<BrowserTargetPolicy.Grant> documentGrants) {
            this(epoch, allowlist, targetPolicy, documentGrants, List.of());
        }

        public Snapshot {
            allowlist = List.copyOf(allowlist);
            documentGrants = List.copyOf(documentGrants);
            denials = List.copyOf(denials);
        }

        @Override public String toString() { return "BrowserDomainSnapshot[redacted]"; }
    }

    /** Policy result for a trusted runtime adapter. */
    public record Result(Outcome outcome, String code, Epoch epoch, Pending pending) { }

    public static PolicyException failure(String code) { return new PolicyException(code); }

    /** Fixed error codes only; source inputs and database causes are intentionally excluded. */
    public static final class PolicyException extends RuntimeException {
        private PolicyException(String code) { super(code); }
    }
}
