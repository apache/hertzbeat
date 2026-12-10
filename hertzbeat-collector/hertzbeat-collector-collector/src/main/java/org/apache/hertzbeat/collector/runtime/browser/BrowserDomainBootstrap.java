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
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import java.net.URI;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Trusted server snapshot for one owned manual scope, supplied before the first network navigation. */
@com.fasterxml.jackson.annotation.JsonIgnoreType
public record BrowserDomainBootstrap(BrowserDomainReply.Binding binding, long seq, String nonce, List<String> allowlist,
                                     BrowserDomainReply.Epoch epoch, BrowserTargetPolicy targetPolicy,
                                     BrowserTargetPolicy.RootAdmission rootAdmission, String executionMode,
                                     List<BrowserTargetPolicy.Grant> documentGrants, List<BrowserTargetPolicy.Denial> denials) {
    public BrowserDomainBootstrap(BrowserDomainReply.Binding binding, long seq, String nonce, List<String> allowlist,
                                  BrowserDomainReply.Epoch epoch) {
        this(binding, seq, nonce, allowlist, epoch, null, null, null, List.of(), List.of());
    }

    public BrowserDomainBootstrap(BrowserDomainReply.Binding binding, long seq, String nonce, List<String> allowlist,
            BrowserDomainReply.Epoch epoch, BrowserTargetPolicy targetPolicy, BrowserTargetPolicy.RootAdmission rootAdmission, String executionMode) {
        this(binding, seq, nonce, allowlist, epoch, targetPolicy, rootAdmission, executionMode, List.of(), List.of());
    }

    public BrowserDomainBootstrap(BrowserDomainReply.Binding binding, long seq, String nonce, List<String> allowlist,
            BrowserDomainReply.Epoch epoch, BrowserTargetPolicy targetPolicy, BrowserTargetPolicy.RootAdmission rootAdmission,
            String executionMode, List<BrowserTargetPolicy.Grant> documentGrants) {
        this(binding, seq, nonce, allowlist, epoch, targetPolicy, rootAdmission, executionMode, documentGrants, List.of());
    }

    public BrowserDomainBootstrap {
        if (binding == null || epoch == null || seq < 1 || seq > BrowserDomainReply.MAX_SAFE_INTEGER
                || allowlist == null || allowlist.size() > 128) throw BrowserDomainReply.invalid();
        BrowserDomainReply.uuid(nonce);
        allowlist = allowlist.stream().map(targetPolicy == null ? BrowserDomainReply::canonicalOrigin : BrowserTargetPolicy::canonicalOrigin).toList();
        documentGrants = List.copyOf(documentGrants);
        denials = List.copyOf(denials);
        if (new HashSet<>(allowlist).size() != allowlist.size()) throw BrowserDomainReply.invalid();
        if (targetPolicy != null) {
            if (rootAdmission == null || !java.util.Set.of("INTERACTIVE", "UNATTENDED").contains(executionMode)
                    || !binding.contextId().equals(targetPolicy.binding().browserSessionId())
                    || binding.deadline() != targetPolicy.binding().expiresAt() || !allowlist.contains(rootAdmission.origin())
                    || allowlist.size() > BrowserTargetPolicy.GRANT_LIMIT || documentGrants.size() > BrowserTargetPolicy.GRANT_LIMIT
                    || denials.size() > BrowserTargetPolicy.DENIAL_LIMIT
                    || "REVIEWED_FLOW".equals(rootAdmission.source()) && targetPolicy.realmFingerprint() == null) {
                throw BrowserDomainReply.invalid();
            }
        } else if (rootAdmission != null || executionMode != null) throw BrowserDomainReply.invalid();
    }

    void requireTarget(String target, long deadline) {
        try {
            URI uri = URI.create(target);
            if (uri.getHost() == null || uri.getRawUserInfo() != null || uri.getScheme() == null) throw BrowserDomainReply.invalid();
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            int port = uri.getPort() < 0 ? "https".equals(scheme) ? 443 : 80 : uri.getPort();
            String origin = targetPolicy == null ? BrowserDomainReply.canonicalOrigin(scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + ":" + port)
                    : BrowserTargetPolicy.originFromUrl(target);
            if (binding.deadline() != deadline || deadline <= System.currentTimeMillis() || !allowlist.contains(origin)
                    || targetPolicy != null && !rootAdmission.origin().equals(origin)) {
                throw new IllegalArgumentException("DOMAIN_UNVERIFIED");
            }
        } catch (IllegalArgumentException invalid) { throw new IllegalArgumentException("DOMAIN_UNVERIFIED"); }
    }

    JsonObject command() {
        var value = new Gson().toJsonTree(Map.of("binding", binding, "seq", seq, "nonce", nonce, "allowlist", allowlist,
                "epoch", epoch)).getAsJsonObject();
        value.add("intentId", JsonNull.INSTANCE);
        if (targetPolicy != null) {
            value.add("intentDecision", JsonNull.INSTANCE);
            value.add("targetPolicy", new Gson().toJsonTree(targetPolicy));
            value.add("rootAdmission", new Gson().toJsonTree(rootAdmission));
            value.addProperty("executionMode", executionMode);
            value.add("documentGrants", new Gson().toJsonTree(documentGrants));
            value.add("denials", new Gson().toJsonTree(denials));
        }
        return value;
    }

    @Override public String toString() { return "BrowserDomainBootstrap[redacted]"; }
}
