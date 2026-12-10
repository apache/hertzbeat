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

import java.net.URI;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainBootstrap;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Server-only creation of an owned Direct namespace, before its first document request. */
@Component
public class BrowserDomainOwnedScopes {
    private final BrowserDomainPolicyService policy;
    private final BrowserDomainHttpAccess access;
    private final BrowserDomainTransport transport;
    private BrowserTargetScopeService targets;

    public BrowserDomainOwnedScopes(BrowserDomainPolicyService policy, BrowserDomainHttpAccess access, BrowserDomainTransport transport) {
        this.policy = policy;
        this.access = access;
        this.transport = transport;
    }

    @org.springframework.beans.factory.annotation.Autowired
    public void setTargets(BrowserTargetScopeService targets) { this.targets = targets; }

    public Prepared prepare(Owner owner, String run, String scope, String target, long deadline) {
        return prepare(owner, run, scope, target, deadline, "recording:" + run, false);
    }

    public Prepared prepare(Owner owner, String run, String scope, String target, long deadline, String reference) {
        return prepare(owner, run, scope, target, deadline, reference, true);
    }

    private Prepared prepare(Owner owner, String run, String scope, String target, long deadline, String reference, boolean recordingReference) {
        access.requireWorkbenchAccess(owner, CommonConstants.MAIN_COLLECTOR_NODE);
        if (targets != null) {
            boolean direct = BrowserDirectRecordingIdentity.TARGET.equals(scope)
                    && reference != null && reference.matches("recording:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}");
            String root = direct ? BrowserDirectRecordingIdentity.root(
                    org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.originFromUrl(target)) : reference;
            return prepare(new BrowserTargetScopeService.Admission(owner, root, scope, CommonConstants.MAIN_COLLECTOR_NODE,
                    "EXPLICIT_USER_START", "INTERACTIVE", direct, null), run, scope, target, deadline, direct && recordingReference ? reference : null);
        }
        String origin = initialOrigin(target);
        var session = new BrowserDomainPolicy.Session(run, scope, UUID.randomUUID().toString(), CommonConstants.MAIN_COLLECTOR_NODE, deadline);
        var snapshot = policy.prepareOwned(owner, session, origin);
        if (!snapshot.allowlist().contains(origin)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "BROWSER_DOMAIN_PERMANENT_DENY");
        var binding = new BrowserDomainReply.Binding(UUID.randomUUID().toString(), session.contextId(), deadline);
        var epoch = new BrowserDomainReply.Epoch(snapshot.epoch().bindingId(), Long.toString(snapshot.epoch().permanent()), Long.toString(snapshot.epoch().session()));
        return new Prepared(owner, session, origin, snapshot, new BrowserDomainBootstrap(binding, 1, UUID.randomUUID().toString(), snapshot.allowlist(), epoch));
    }

    /** Only captured Manager admissions can call this overload after leaving the request thread. */
    public Prepared prepare(BrowserTargetScopeService.Admission admission, String run, String scope, String target, long deadline) {
        return prepare(admission, run, scope, target, deadline, null);
    }

    private Prepared prepare(BrowserTargetScopeService.Admission admission, String run, String scope, String target,
                             long deadline, String metadataRoot) {
        if (targets == null) throw BrowserDomainPolicy.failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
        String origin = org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.originFromUrl(target);
        var session = new BrowserDomainPolicy.Session(run, scope, UUID.randomUUID().toString(), admission.collectorZone(), deadline);
        var snapshot = targets.prepare(admission, session, origin, metadataRoot);
        var binding = new BrowserDomainReply.Binding(UUID.randomUUID().toString(), session.contextId(), deadline);
        var epoch = new BrowserDomainReply.Epoch(snapshot.epoch().bindingId(), Long.toString(snapshot.epoch().permanent()), Long.toString(snapshot.epoch().session()));
        var root = new org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.RootAdmission(origin, admission.source());
        var bootstrap = new BrowserDomainBootstrap(binding, 1, UUID.randomUUID().toString(), snapshot.allowlist(), epoch,
                snapshot.targetPolicy(), root, admission.executionMode(), snapshot.documentGrants(), snapshot.denials());
        return new Prepared(admission.owner(), session, origin, snapshot, bootstrap);
    }

    public void register(BrowserDomainChannel handle, BrowserDomainPolicy.Snapshot candidate) {
        // Register before the second durable read: a concurrent rule write either sees this exact scope or precedes this read.
        transport.register(handle, candidate);
        try {
            var current = targets != null && targets.contains(handle.capturedOwner(), handle.capturedSession())
                    ? targets.snapshot(handle.capturedOwner(), handle.capturedSession())
                    : policy.prepareOwned(handle.capturedOwner(), handle.capturedSession(), handle.initialOrigin());
            if (!candidate.equals(current)) throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_POLICY_CONFLICT");
        } catch (RuntimeException changed) {
            handle.failClosed();
            throw changed;
        }
    }

    public void acknowledge(BrowserDomainChannel handle) {
        if (targets == null || !targets.contains(handle.capturedOwner(), handle.capturedSession())) return;
        // A live approval can already be using the registered transport while the first navigation finishes.
        targets.acknowledge(handle.capturedOwner(), handle.capturedSession(), handle.rootAdmission(), handle.capability());
    }

    public BrowserDomainPolicy.Snapshot snapshot(Owner owner, BrowserDomainPolicy.Session session) {
        if (targets == null || !targets.contains(owner, session)) throw BrowserDomainPolicy.failure("BROWSER_TARGET_MANAGED_SCOPE_REQUIRED");
        return targets.snapshot(owner, session);
    }

    public void adopt(Owner owner, BrowserDomainPolicy.Session previous, BrowserDomainPolicy.Session next, BrowserDomainChannel handle,
                      org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.RootReceipt recordingRoot) {
        var snapshot = targets.adopt(owner, previous, next, recordingRoot);
        transport.register(handle, snapshot);
    }

    public void synchronize(BrowserDomainChannel handle) {
        transport.observeTargets(handle);
        transport.apply(handle, () -> targets.snapshot(handle.capturedOwner(), handle.capturedSession()), null, null);
    }

    /** Confirm a final observation batch before sealing; no authorization rules are changed. */
    public void sealRecording(BrowserDomainChannel handle, String reference) {
        if (targets == null) throw BrowserDomainPolicy.failure("BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED");
        try {
            acknowledge(handle);
            var reply = transport.observeTargets(handle);
            if (!org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.PROTOCOL.equals(reply.capability().mode())
                    || !"VERIFIED".equals(reply.capability().status())) throw BrowserDomainPolicy.failure("BROWSER_TARGET_EGRESS_UNVERIFIED");
            var decisions = targets.observe(handle.capturedOwner(), handle.capturedSession(), reply.intents(), reply.observations());
            if (!"APPLIED".equals(transport.apply(handle,
                    () -> targets.snapshot(handle.capturedOwner(), handle.capturedSession()), null, null).status())) {
                throw BrowserDomainPolicy.failure("BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE");
            }
            for (var decision : decisions) {
                if (!"APPLIED".equals(transport.apply(handle, () -> targets.snapshot(handle.capturedOwner(), handle.capturedSession()),
                        decision.intentId(), decision.intentDecision()).status())) {
                    throw BrowserDomainPolicy.failure("BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE");
                }
            }
            handle.check();
            targets.sealRecording(handle.capturedOwner(), handle.capturedSession(), reference);
        } catch (RuntimeException unconfirmed) {
            handle.failClosed();
            throw unconfirmed;
        }
    }

    public void revoke(Owner owner, BrowserDomainPolicy.Session session) {
        if (targets != null && targets.contains(owner, session)) {
            targets.revoke(owner, session);
            return;
        }
        try { policy.revokeSession(owner, session); }
        catch (BrowserDomainPolicy.PolicyException unavailable) {
            // The caller still fences the writer and confirms native process cleanup.
        }
    }

    public void requireOwner(Owner owner) { access.requireWorkbenchAccess(owner, CommonConstants.MAIN_COLLECTOR_NODE); }

    private static String initialOrigin(String target) {
        try {
            var uri = URI.create(target);
            if (uri.getRawUserInfo() != null || uri.getHost() == null) throw new IllegalArgumentException();
            return BrowserDomainOrigin.canonical(uri.getScheme() + "://" + uri.getRawAuthority());
        } catch (IllegalArgumentException invalid) { throw new IllegalArgumentException("BROWSER_DOMAIN_ORIGIN_INVALID"); }
    }

    /** No user request can supply or replace this prepared context or policy snapshot. */
    @com.fasterxml.jackson.annotation.JsonIgnoreType
    public record Prepared(Owner owner, BrowserDomainPolicy.Session session, String initialOrigin, BrowserDomainPolicy.Snapshot snapshot,
                           BrowserDomainBootstrap bootstrap) {
        @Override public String toString() { return "BrowserDomainPrepared[redacted]"; }
    }
}
