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

import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;

/** Read and revoke only: creation still requires a live, trusted native document observation. */
@Service
public class BrowserDirectRecordingPolicy {
    private final BrowserTargetPolicyStore store;
    private final BrowserDomainHttpAccess access;
    private final BrowserDomainApprovals approvals;

    public BrowserDirectRecordingPolicy(
            BrowserTargetPolicyStore store,
            BrowserDomainHttpAccess access,
            BrowserDomainApprovals approvals) {
        this.store = store;
        this.access = access;
        this.approvals = approvals;
    }

    /** An owner-scoped persistent document decision and its revision. */
    public record Entry(
            String ruleId,
            String origin,
            String kind,
            BrowserDomainPolicy.Decision decision,
            List<String> addresses,
            String executorZone,
            String policyRevision,
            String environmentId) {}

    /** Remembered decisions associated with one canonical initial origin. */
    public record Review(String origin, List<Entry> entries) {}

    public Review review(String origin) {
        origin = BrowserTargetPolicy.canonicalOrigin(origin);
        var owner = access.owner();
        access.requireWorkbenchAccess(owner, CommonConstants.MAIN_COLLECTOR_NODE);
        var entries = new ArrayList<Entry>();
        for (var subject :
                store.subjects(
                        owner,
                        BrowserDirectRecordingIdentity.root(origin),
                        CommonConstants.MAIN_COLLECTOR_NODE)) {
            var current = store.read(subject);
            for (var rule : current.rules()) {
                if (!BrowserDirectRecordingIdentity.TARGET.equals(rule.targetId())
                        || !"DOCUMENT".equals(rule.kind())) continue;
                entries.add(
                        new Entry(
                                id(subject, rule),
                                rule.origin(),
                                rule.kind(),
                                rule.decision(),
                                rule.addresses(),
                                subject.collectorZone(),
                                Long.toString(current.revision()),
                                environment(subject)));
            }
        }
        return new Review(origin, List.copyOf(entries));
    }

    public Review revoke(String origin, String ruleId, String expectedPolicyRevision) {
        origin = BrowserTargetPolicy.canonicalOrigin(origin);
        BrowserTargetPolicy.decimal(expectedPolicyRevision);
        if (ruleId == null || !ruleId.matches("[a-f0-9]{64}"))
            throw BrowserDomainPolicy.failure("BROWSER_TARGET_RULE_STALE");
        var owner = access.owner();
        access.requireWorkbenchAccess(owner, CommonConstants.MAIN_COLLECTOR_NODE);
        String root = BrowserDirectRecordingIdentity.root(origin);
        for (var subject : store.subjects(owner, root, CommonConstants.MAIN_COLLECTOR_NODE)) {
            var current = store.read(subject);
            var matched =
                    current.rules().stream()
                            .filter(
                                    rule ->
                                            BrowserDirectRecordingIdentity.TARGET.equals(
                                                            rule.targetId())
                                                    && "DOCUMENT".equals(rule.kind())
                                                    && id(subject, rule).equals(ruleId))
                            .findFirst();
            if (matched.isEmpty()) continue;
            if (!Long.toString(current.revision()).equals(expectedPolicyRevision))
                throw BrowserDomainPolicy.failure("BROWSER_TARGET_POLICY_CONFLICT");
            store.replace(
                    subject,
                    current.revision(),
                    current.rules().stream().filter(rule -> !rule.equals(matched.get())).toList(),
                    owner.principal(),
                    System.currentTimeMillis());
            // Removing ALLOW must restrict all live scopes before a successful response. A removed
            // DENY never
            // expands the current session; the next explicit recording start can request permission
            // again.
            approvals.synchronizeTargets(owner, root);
            return review(origin);
        }
        // A retry after a committed deletion still fences every live scope before reporting the
        // stale rule.
        approvals.synchronizeTargets(owner, root);
        throw BrowserDomainPolicy.failure("BROWSER_TARGET_RULE_STALE");
    }

    private static String environment(BrowserTargetPolicyStore.Subject subject) {
        return BrowserDirectRecordingIdentity.hash(
                subject.owner().workspace()
                        + "\n"
                        + subject.owner().principal()
                        + "\n"
                        + subject.rootFlowId()
                        + "\n"
                        + subject.collectorZone()
                        + "\n"
                        + subject.realmFingerprint());
    }

    private static String id(
            BrowserTargetPolicyStore.Subject subject, BrowserTargetPolicyStore.Rule rule) {
        return BrowserDirectRecordingIdentity.hash(
                subject.owner().workspace()
                        + "\n"
                        + subject.owner().principal()
                        + "\n"
                        + subject.rootFlowId()
                        + "\n"
                        + subject.collectorZone()
                        + "\n"
                        + subject.realmFingerprint()
                        + "\n"
                        + rule.key());
    }
}
