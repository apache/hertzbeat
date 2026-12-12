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

package org.apache.hertzbeat.manager.inspection;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import jakarta.annotation.PreDestroy;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.util.HashMap;
import java.util.Map;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;
import java.util.function.ToIntFunction;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionLogin;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserPageCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserPageReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeRunner;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.springframework.stereotype.Service;

/** Run/invocation ownership is private host state, separate from persisted login sessions and public graph variables. */
@Service
public class InspectionBrowserFlows {
    private static final Set<String> RUN_COMMANDS = Set.of("take", "frame", "authInput", "authSubmit", "resume", "release");
    private final BrowserInspectionRuntimeGateway browser;
    private final BrowserInspectionSessions sessions;
    private final BrowserInspectionCredentialResolver credentials;
    private final Map<String, Lease> leases = new HashMap<>();
    private boolean stopping;
    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes ownedDomains;

    public InspectionBrowserFlows(BrowserInspectionRuntimeGateway browser, BrowserInspectionSessions sessions,
                                  BrowserInspectionCredentialResolver credentials) {
        this.browser = browser;
        this.sessions = sessions;
        this.credentials = credentials;
    }

    @org.springframework.beans.factory.annotation.Autowired
    public void setOwnedDomains(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes domains) { ownedDomains = domains; }

    /** Only the Direct service's explicit namespace opt-in calls this overload. */
    public BrowserVisualResult executeOwned(InspectionRecordingStore.Owner owner, String runId, String scope, String reference,
            JsonObject parameters, long deadline, long startupDeadline, BooleanSupplier cancelled) {
        if (ownedDomains == null || !scope.matches("[A-Za-z0-9:_-]{1,200}")) throw new WorkspaceException(409, "BROWSER_DOMAIN_EGRESS_UNVERIFIED");
        String key = runId + "/" + scope;
        org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes.Prepared prepared;
        Lease lease;
        synchronized (leases) {
            if (stopping || leases.containsKey(key)) throw new IllegalArgumentException("BROWSER_SCOPE_BUSY");
            prepared = ownedDomains.prepare(owner, runId, scope, text(parameters, "url"), deadline, reference);
            BrowserFlowProcess process;
            try {
                process = browser.openRecording(text(parameters, "url"), deadline, prepared.bootstrap());
            } catch (RuntimeException unavailable) {
                ownedDomains.revoke(owner, prepared.session());
                throw unavailable;
            }
            lease = new Lease(reference, text(parameters, "url"), process, null, null, deadline);
            lease.namespaceOwner = owner;
            lease.domainLease = prepared.bootstrap().binding().leaseId();
            lease.domainContext = prepared.session().contextId();
            lease.domainWorkspace = owner.workspace();
            lease.domainSequence = prepared.bootstrap().seq();
            lease.initialOrigin = prepared.initialOrigin();
            leases.put(key, lease);
        }
        var handle = new DomainAccess(lease, owner, null, prepared.session());
        ownedDomains.register(handle, prepared.snapshot());
        long remaining = Math.min(deadline, startupDeadline) - System.currentTimeMillis();
        if (remaining <= 0) throw new WorkspaceException(409, "BROWSER_DOMAIN_STARTUP_TIMEOUT");
        var task = parameters.deepCopy();
        task.addProperty("phase", "open");
        if (!task.has("steps")) task.add("steps", new JsonArray());
        var result = lease.process.execute(task, null, null, null, remaining,
                () -> cancelled.getAsBoolean() || System.currentTimeMillis() >= startupDeadline);
        if (result.passed()) ownedDomains.acknowledge(handle);
        return result;
    }

    public boolean namespace(String runId, String scope) {
        synchronized (leases) {
            var lease = leases.get(runId + "/" + scope);
            return lease != null && lease.namespaceOwner != null;
        }
    }

    public void requireNamespaceOwner(String runId, String scope, InspectionRecordingStore.Owner owner) {
        if (ownedDomains == null) throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
        ownedDomains.requireOwner(owner);
        Lease lease;
        synchronized (leases) { lease = leases.get(runId + "/" + scope); }
        if (lease == null || !owner.equals(lease.namespaceOwner)) throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
    }

    /** The exact document writer, not a public raw workspace route, controls an owned namespace. */
    public BrowserWorkspaceReply workspaceOwned(String run, String scope, InspectionRecordingStore.Owner owner,
            String client, BrowserWorkspaceCommand command) {
        if (ownedDomains == null) throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
        ownedDomains.requireOwner(owner);
        return workspaceInternal(run, scope, owner.principal(), client, command, owner, false);
    }

    /** Private binding lookup; the caller must already hold the recording document writer fence. */
    public DomainAccess domain(String runId, String scope, InspectionRecordingStore.Owner owner, String executorClient) {
        Lease lease;
        synchronized (leases) { lease = leases.get(runId + "/" + scope); }
        if (lease == null) throw new WorkspaceException(410, "BROWSER_DOMAIN_SESSION_CLOSED");
        synchronized (lease) {
            if (!owner.principal().equals(lease.actor) || !executorClient.equals(lease.clientId)) {
                throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
            }
            if (lease.domainWorkspace == null) lease.domainWorkspace = owner.workspace();
            var session = new org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session(
                    runId, scope, lease.domainContext, org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE, lease.deadline);
            var access = new DomainAccess(lease, owner, executorClient, session);
            access.check();
            return access;
        }
    }

    /** Private server generation; never serialized into a public approval response. */
    @com.fasterxml.jackson.annotation.JsonIgnoreType
    public static final class DomainAccess implements org.apache.hertzbeat.manager.inspection.domain.BrowserDomainChannel {
        private final Lease lease;
        private final InspectionRecordingStore.Owner owner;
        private final String executorClient;
        private final org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session session;

        private DomainAccess(Lease lease, InspectionRecordingStore.Owner owner, String executorClient,
                org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session session) {
            this.lease = lease;
            this.owner = owner;
            this.executorClient = executorClient;
            this.session = session;
        }

        public org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session session() {
            check();
            return session;
        }

        public void requireOwner(InspectionRecordingStore.Owner expected) {
            if (!owner.equals(expected)) throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
            check();
        }

        public void check() {
            synchronized (lease) {
                if ((!lease.managedRun && (!owner.principal().equals(lease.actor) || !java.util.Objects.equals(executorClient, lease.clientId)))
                        || !owner.workspace().equals(lease.domainWorkspace) || !session.contextId().equals(lease.domainContext)
                        || !lease.process.available() || !lease.managedRun && System.currentTimeMillis() >= lease.expiresAt
                        || System.currentTimeMillis() >= lease.deadline) {
                    throw new WorkspaceException(410, "BROWSER_DOMAIN_SESSION_CLOSED");
                }
            }
        }

        public boolean namespace() { return lease.namespaceOwner != null; }

        BrowserPageReply page(String recordingId, BrowserPageCommand command) {
            synchronized (lease) {
                check();
                checkNative();
                if (lease.managedRun || !lease.reference.equals("recording:" + recordingId)) {
                    throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
                }
                try {
                    var result = lease.process.page(nativeBinding(), command);
                    if (result.leaseExpiresAt() != null) lease.expiresAt = result.leaseExpiresAt();
                    return result.reply();
                } catch (IllegalArgumentException unconfirmed) {
                    throw new WorkspaceException(409, "WORKSPACE_ACTION_UNCONFIRMED");
                }
            }
        }

        public InspectionRecordingStore.Owner capturedOwner() { return owner; }

        public org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session capturedSession() { return session; }

        public String initialOrigin() { return lease.initialOrigin; }

        public void checkNative() {
            synchronized (lease) {
                if (!namespace() || !owner.equals(lease.namespaceOwner) || !session.contextId().equals(lease.domainContext)
                        || !lease.process.available() || System.currentTimeMillis() >= lease.deadline) {
                    throw new WorkspaceException(410, "BROWSER_DOMAIN_SESSION_CLOSED");
                }
            }
        }

        public org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply observe() {
            synchronized (lease) {
                check();
                checkNative();
                return lease.process.domainPending(nativeBinding());
            }
        }

        public org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply apply(
                org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Snapshot snapshot, String intentId, boolean restriction) {
            return apply(snapshot, intentId, restriction, intentId == null ? null : "ALLOW");
        }

        public org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply apply(
                org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Snapshot snapshot, String intentId, boolean restriction, String intentDecision) {
            synchronized (lease) {
                if (restriction) {
                    checkNative();
                } else {
                    check();
                }
                checkNative();
                if (lease.actor == null && !lease.managedRun) {
                    failClosed();
                    throw new WorkspaceException(410, "BROWSER_DOMAIN_SESSION_CLOSED");
                }
                long sequence = ++lease.domainSequence;
                var epoch = new org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Epoch(snapshot.epoch().bindingId(),
                        Long.toString(snapshot.epoch().permanent()), Long.toString(snapshot.epoch().session()));
                return lease.process.domainApply(nativeBinding(), sequence, java.util.UUID.randomUUID().toString(), intentId, snapshot.allowlist(), epoch,
                        snapshot.targetPolicy(), intentDecision, snapshot.documentGrants(), snapshot.denials());
            }
        }

        public org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.RootReceipt rootAdmission() {
            checkNative();
            return lease.process.rootAdmission();
        }

        public org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Capability capability() {
            checkNative();
            return lease.process.domainCapability();
        }

        /** Private state never passes through workspace replies or checkpoint content. */
        public String sessionSnapshot(String readyText) {
            synchronized (lease) {
                check();
                checkNative();
                String state = lease.process.sessionSnapshot(readyText);
                check();
                checkNative();
                return state;
            }
        }

        public String initialTarget() {
            check();
            return lease.url;
        }

        void fillRecordingCredential(String recordingId, org.apache.hertzbeat.collector.runtime.browser.BrowserRecordingFill command,
                                     org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionLogin login) {
            synchronized (lease) {
                check();
                checkNative();
                if (lease.managedRun || !lease.reference.equals("recording:" + recordingId)) {
                    throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
                }
                try {
                    lease.process.fillRecordingCredential(nativeBinding(), command, login);
                } catch (IllegalArgumentException rejected) {
                    String code = rejected.getMessage();
                    throw new WorkspaceException(409, code != null && code.startsWith("RECORDING_FILL_")
                            ? code : "RECORDING_FILL_UNAVAILABLE");
                }
            }
        }

        public boolean failClosed() {
            synchronized (lease) {
                if (namespace() && owner.equals(lease.namespaceOwner) && session.contextId().equals(lease.domainContext)) {
                    lease.revoke();
                    lease.process.close();
                    return lease.process.cleaned();
                }
                return !lease.process.available() && lease.process.cleaned();
            }
        }

        private org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Binding nativeBinding() {
            return new org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Binding(lease.domainLease, session.contextId(), lease.deadline);
        }

        @Override public String toString() { return "BrowserDomainAccess[redacted]"; }
    }

    private enum OpenMode { REPLAY, MANAGED_REPLAY, RECORDING }

    public BrowserVisualResult executeRecording(String runId, String scope, String reference, String phase, JsonObject parameters,
            BrowserRuntimeRunner.ModelSnapshot model, long deadline, long timeout, BooleanSupplier cancelled) {
        return executeInternal(runId, scope, reference, phase, parameters, model, deadline, timeout, cancelled, null, OpenMode.RECORDING);
    }

    public BrowserVisualResult execute(String runId, String scope, String reference, String phase, JsonObject parameters,
            BrowserRuntimeRunner.ModelSnapshot model, long deadline, long timeout, BooleanSupplier cancelled) {
        return executeInternal(runId, scope, reference, phase, parameters, model, deadline, timeout, cancelled, null, OpenMode.REPLAY);
    }

    /** Graph execution uses only captured Manager admissions, while preserving credential and saved-session leases. */
    public BrowserVisualResult executeManaged(String runId, String scope, String reference, String phase, JsonObject parameters,
            BrowserRuntimeRunner.ModelSnapshot model, long deadline, long timeout, BooleanSupplier cancelled,
            org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService.Admission admission) {
        return executeInternal(runId, scope, reference, phase, parameters, model, deadline, timeout, cancelled, admission, OpenMode.MANAGED_REPLAY);
    }

    private BrowserVisualResult executeInternal(String runId, String scope, String reference, String phase, JsonObject parameters,
            BrowserRuntimeRunner.ModelSnapshot model, long deadline, long timeout, BooleanSupplier cancelled,
            org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService.Admission admission, OpenMode mode) {
        boolean managed = mode == OpenMode.MANAGED_REPLAY;
        if (!scope.matches("[A-Za-z0-9:_-]{1,200}")) throw new IllegalArgumentException("BROWSER_SCOPE_INVALID");
        String key = runId + "/" + scope;
        Lease lease;
        org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes.Prepared managedPrepared = null;
        synchronized (leases) {
            if (stopping) throw new IllegalArgumentException("BROWSER_FLOW_UNAVAILABLE");
            lease = leases.get(key);
            if ("open".equals(phase)) {
                if (lease != null) throw new IllegalArgumentException("BROWSER_SCOPE_BUSY");
                String url = text(parameters, "url");
                var saved = sessions.acquire(text(parameters, "sessionRef"), url, runId);
                try {
                    var login = saved == null ? credentials.resolve(text(parameters, "credentialRef"),
                            text(parameters, "credentialBindingRef"), url, parameters.getAsJsonObject("login"), runId) : saved.login();
                    var prepared = !managed ? null : ownedDomains.prepare(java.util.Objects.requireNonNull(admission), runId, scope, url, deadline);
                    managedPrepared = prepared;
                    BrowserFlowProcess process = switch (mode) {
                        case RECORDING -> browser.openRecording(url, deadline, null);
                        case REPLAY -> browser.openFlow(url, deadline);
                        case MANAGED_REPLAY -> browser.openFlow(url, deadline, prepared.bootstrap());
                    };
                    lease = new Lease(reference, url, process, saved, login, deadline);
                    lease.interactiveRun = mode == OpenMode.REPLAY || (managed && "INTERACTIVE".equals(admission.executionMode()));
                    if (prepared != null) {
                        lease.namespaceOwner = admission.owner();
                        lease.domainLease = prepared.bootstrap().binding().leaseId();
                        lease.domainContext = prepared.session().contextId();
                        lease.domainWorkspace = admission.owner().workspace();
                        lease.domainSequence = prepared.bootstrap().seq();
                        lease.initialOrigin = prepared.initialOrigin();
                        lease.managedRun = true;
                        lease.expiresAt = deadline;
                    }
                    leases.put(key, lease);
                } catch (RuntimeException failure) {
                    try {
                        if (managedPrepared != null) ownedDomains.revoke(admission.owner(), managedPrepared.session());
                    } finally {
                        if (lease != null) lease.process.close();
                        if (saved != null) saved.close();
                    }
                    throw failure;
                }
            }
        }
        if (lease == null || managed != lease.managedRun || !lease.reference.equals(reference) || !lease.url.equals(text(parameters, "url"))) {
            throw new IllegalArgumentException("BROWSER_SCOPE_INVALID");
        }
        if (managedPrepared != null) {
            try { ownedDomains.register(new DomainAccess(lease, admission.owner(), lease.clientId, managedPrepared.session()), managedPrepared.snapshot()); }
            catch (RuntimeException rejected) {
                closeLease(key, lease);
                throw rejected;
            }
        }
        var task = parameters.deepCopy();
        task.addProperty("phase", phase);
        if (!task.has("steps")) task.add("steps", new JsonArray());
        var login = "open".equals(phase) || "login".equals(phase) ? lease.login : null;
        if ("login".equals(phase) && model == null && login != null && "ai".equals(login.mode())) {
            // Without an authorized model, an expired saved state must go back to its owner for renewal.
            if (lease.saved == null) throw new IllegalArgumentException("MODEL_PROFILE_REQUIRED");
            login = null;
        }
        var result = lease.process.execute(task, login,
                lease.saved == null ? null : lease.saved.session(), model, timeout, cancelled);
        if (managed && "open".equals(phase) && result.passed()) ownedDomains.acknowledge(managedRunDomain(runId, scope, lease.namespaceOwner));
        if (lease.saved != null && !"open".equals(phase)) lease.saved.finish(result);
        return result;
    }

    /** A manual run has one server-held writer identity; HTTP cannot replace it or select another owner. */
    public DomainAccess runDomain(String runId, String scope, InspectionRecordingStore.Owner owner) {
        DomainAccess access = managedRunDomain(runId, scope, owner);
        access.lease.requireOperatorWorkspace();
        return access;
    }

    private DomainAccess managedRunDomain(String runId, String scope, InspectionRecordingStore.Owner owner) {
        Lease lease;
        synchronized (leases) { lease = leases.get(runId + "/" + scope); }
        if (lease == null || !lease.managedRun || !owner.equals(lease.namespaceOwner)) throw new WorkspaceException(403, "BROWSER_TARGET_FORBIDDEN");
        var session = new org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session(runId, scope, lease.domainContext,
                org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE, lease.deadline);
        var result = new DomainAccess(lease, owner, lease.clientId, session);
        result.check();
        return result;
    }

    /** A recording source is publishable only after confirmed metadata sealing and native cleanup. */
    public boolean closeRecordingScope(String runId, String scope, String recordingId) {
        String key = runId + "/" + scope;
        Lease lease;
        synchronized (leases) { lease = leases.get(key); }
        if (lease == null || lease.namespaceOwner == null || ownedDomains == null
                || !lease.reference.equals("recording:" + recordingId)) {
            throw new WorkspaceException(409, "BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE");
        }
        synchronized (lease) {
            try {
                var session = new org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session(runId, scope,
                        lease.domainContext, org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE, lease.deadline);
                ownedDomains.sealRecording(new DomainAccess(lease, lease.namespaceOwner, lease.clientId, session), "recording:" + recordingId);
            } catch (RuntimeException incomplete) {
                closeLease(key, lease);
                throw incomplete;
            }
            return closeLease(key, lease);
        }
    }

    public boolean closeScope(String runId, String scope) {
        String key = runId + "/" + scope;
        Lease lease;
        synchronized (leases) { lease = leases.get(key); }
        return lease == null || closeLease(key, lease);
    }

    private boolean closeLease(String key, Lease lease) {
        synchronized (lease) {
            if (lease.namespaceOwner != null && ownedDomains != null) {
                var session = new org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session(key.substring(0, key.indexOf('/')),
                        key.substring(key.indexOf('/') + 1), lease.domainContext, org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE,
                        lease.deadline);
                ownedDomains.revoke(lease.namespaceOwner, session);
            }
            lease.revoke();
            try {
                if (!lease.process.retryCleanup()) lease.process.close();
                boolean clean = lease.process.cleaned();
                if (clean) {
                    if (lease.saved != null) lease.saved.close();
                    synchronized (leases) { leases.remove(key, lease); }
                }
                return clean;
            }
            catch (RuntimeException unavailable) { return false; }
        }
    }

    public boolean close(String runId) {
        List<String> keys;
        synchronized (leases) { keys = leases.keySet().stream().filter(key -> key.startsWith(runId + "/")).toList(); }
        boolean clean = true;
        for (String key : keys) clean &= closeScope(runId, key.substring(runId.length() + 1));
        return clean;
    }

    /** Metadata only: no URLs, authentication state or operator identity. */
    public List<String> workspaces(String runId) {
        return workspaces(runId, null);
    }

    public List<String> workspaces(String runId, InspectionRecordingStore.Owner owner) {
        return workspaces(runId, owner, lease -> owner == null || lease.allowsRun(owner));
    }

    List<String> recordingWorkspaces(String runId, String recordingId, InspectionRecordingStore.Owner owner) {
        String reference = "recording:" + recordingId;
        return workspaces(runId, owner, lease -> lease.allowsRecording(owner, reference));
    }

    private List<String> workspaces(String runId, InspectionRecordingStore.Owner owner, Predicate<Lease> allowed) {
        if (owner != null && ownedDomains != null) ownedDomains.requireOwner(owner);
        synchronized (leases) {
            String prefix = runId + "/";
            return leases.entrySet().stream().filter(entry -> entry.getKey().startsWith(prefix))
                    .filter(entry -> allowed.test(entry.getValue()) && entry.getValue().operatorWorkspaceAvailable())
                    .map(entry -> entry.getKey().substring(prefix.length())).sorted().toList();
        }
    }

    /** Keeps a verified direct recorder alive while replacing its domain and input leases. */
    RecordingHandoff reattachRecording(String id, String run, String scope, InspectionRecordingStore.Owner owner,
            String client, String replacement, ToIntFunction<BrowserWorkspaceReply> saveCheckpoint) {
        Lease lease;
        synchronized (leases) { lease = leases.get(run + "/" + scope); }
        if (lease == null) return null;
        DomainAccess next;
        int revision;
        synchronized (lease) {
            if (!lease.workspaceAvailable() || !lease.process.canReattachRecording()) return null;
            if (lease.managedRun || !owner.equals(lease.namespaceOwner) || !lease.reference.equals("recording:" + id)) {
                throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
            }
            var previous = new DomainAccess(lease, owner, client, targetSession(run, scope, lease));
            previous.check();
            BrowserWorkspaceReply checkpoint;
            try { checkpoint = lease.process.workspace(new BrowserWorkspaceCommand(java.util.UUID.randomUUID().toString(), "frame", null)); }
            catch (IllegalArgumentException unavailable) { throw new WorkspaceException(409, "WORKSPACE_ACTION_UNCONFIRMED"); }
            // A claimant's frame can renew the worker timer. The Manager still uses the writer's own deadline.
            lease.probedRecording = true;
            revision = saveCheckpoint.applyAsInt(checkpoint);
            if (!recordingReadyForHandoff(checkpoint)) return new RecordingHandoff(null, revision);
            previous.check();
            try {
                var session = resetDomain(run, scope, lease);
                lease.clientId = replacement;
                next = adoptWriter(run, scope, lease, session, lease.process.rootAdmission());
            } catch (RuntimeException unconfirmed) {
                closeUnconfirmedLease(lease);
                throw new WorkspaceException(409, "WORKSPACE_ACTION_UNCONFIRMED");
            }
        }
        try {
            // Policy reconciliation can call back into this lease.
            synchronizeWriter(next);
            synchronized (lease) {
                next.check();
                lease.expiresAt = lease.process.reattachRecording();
                next.check();
            }
            return new RecordingHandoff(next, revision);
        } catch (RuntimeException unconfirmed) {
            try { next.failClosed(); }
            catch (RuntimeException cleanupFailed) { /* The revoked lease stays registered for cleanup. */ }
            throw new WorkspaceException(409, "WORKSPACE_ACTION_UNCONFIRMED");
        }
    }

    record RecordingHandoff(DomainAccess writer, int revision) { }

    private static boolean recordingReadyForHandoff(BrowserWorkspaceReply checkpoint) {
        // A pending navigation or input must settle under its current writer before revoking that writer's grants.
        String error = checkpoint.recordingError() == null ? checkpoint.error() : checkpoint.recordingError();
        if ("WORKSPACE_BUSY".equals(error) || "WORKSPACE_STALE_FRAME".equals(error)) throw new WorkspaceException(409, error);
        // A transfer during manual sign-in or capture consent retains the confirmed prefix for review.
        return error == null && (checkpoint.recordingAuthentication() == null || !"pending".equals(checkpoint.recordingAuthentication().state()))
                && (checkpoint.recordingBoundary() == null || !"pending".equals(checkpoint.recordingBoundary().state()));
    }

    /** Revoke the old generation before a different document client can pass its checkpoint CAS. */
    public BrowserWorkspaceReply prepareDocumentClaim(String runId, String scope, String actor, String clientId,
            String replacementClient, boolean stopRecording) {
        if (replacementClient == null || !replacementClient.matches("[a-zA-Z0-9-]{1,64}")) {
            throw new WorkspaceException(400, "INVALID_WORKSPACE_OWNER");
        }
        String key = runId + "/" + scope;
        Lease lease;
        synchronized (leases) { lease = leases.get(key); }
        if (lease == null) return new BrowserWorkspaceReply(null, List.of());
        BrowserWorkspaceReply reply = new BrowserWorkspaceReply(null, List.of());
        DomainAccess synchronizeAfter = null;
        synchronized (lease) {
            synchronized (leases) {
                if (leases.get(key) != lease) return new BrowserWorkspaceReply("WORKSPACE_ACTION_UNCONFIRMED", List.of());
            }
            lease.requireOperatorWorkspace();
            if (lease.actor != null && (!actor.equals(lease.actor) || !java.util.Objects.equals(clientId, lease.clientId))) {
                throw new WorkspaceException(409, "WORKSPACE_OWNER_CONFLICT");
            }
            if (!lease.workspaceAvailable()) {
                if (!closeLease(key, lease)) return new BrowserWorkspaceReply("DIRECT_RECORDING_CLEANUP_PENDING", List.of());
                return new BrowserWorkspaceReply(null, List.of());
            }
            boolean managedTarget = lease.namespaceOwner != null && lease.process.managedTargetPolicy();
            var reset = new org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session[1];
            try {
                reply = !managedTarget ? lease.process.transferWorkspaceIfDesktopIdle(stopRecording)
                        : lease.process.transferWorkspaceIfDesktopIdle(stopRecording, () -> reset[0] = resetDomain(runId, scope, lease));
                if (reply.error() == null) {
                    if (!managedTarget) lease.rotateDomain();
                    lease.actor = actor;
                    lease.clientId = replacementClient;
                    if (reply.leaseExpiresAt() != null) lease.expiresAt = reply.leaseExpiresAt();
                    if (reset[0] != null) synchronizeAfter = adoptWriter(runId, scope, lease, reset[0], null);
                    else if (managedTarget) lease.resetBeforeNextWriter = true;
                } else if (!lease.process.available()) lease.revoke();
            } catch (RuntimeException unavailable) {
                return managedTarget ? failDocumentClaim(lease, reply) : new BrowserWorkspaceReply("WORKSPACE_ACTION_UNCONFIRMED", List.of());
            }
        }
        if (synchronizeAfter != null) {
            try { synchronizeWriter(synchronizeAfter); }
            catch (RuntimeException unconfirmed) {
                try { synchronizeAfter.failClosed(); }
                catch (RuntimeException cleanupFailed) { /* The captured scope retains its cleanup handle. */ }
                return new BrowserWorkspaceReply("WORKSPACE_ACTION_UNCONFIRMED", reply.steps(), null, null, null, null, null, reply.recordingAuthentication(), reply.recordingBoundary());
            }
        }
        return reply;
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 5000)
    public void reapUnavailable() {
        Map<String, Lease> owned;
        synchronized (leases) { owned = Map.copyOf(leases); }
        for (var entry : owned.entrySet()) {
            var lease = entry.getValue();
            if (!lease.workspaceAvailable()) {
                synchronized (lease) {
                    if (!lease.workspaceAvailable()) closeLease(entry.getKey(), lease);
                }
            }
        }
    }

    @PreDestroy
    public void shutdown() {
        List<String> runs;
        synchronized (leases) {
            stopping = true;
            runs = leases.keySet().stream().map(key -> key.substring(0, key.indexOf('/'))).distinct().toList();
        }
        for (String run : runs) close(run);
    }

    public BrowserWorkspaceReply workspace(String runId, String scope, String actor, String clientId, BrowserWorkspaceCommand command) {
        return workspaceInternal(runId, scope, actor, clientId, command, null, false);
    }

    public BrowserWorkspaceReply runWorkspace(String runId, String scope, InspectionRecordingStore.Owner owner,
            String clientId, BrowserWorkspaceCommand command) {
        if (ownedDomains != null) ownedDomains.requireOwner(owner);
        return workspaceInternal(runId, scope, owner.principal(), clientId, command, owner, true);
    }

    private BrowserWorkspaceReply workspaceInternal(String runId, String scope, String actor, String clientId,
            BrowserWorkspaceCommand command, InspectionRecordingStore.Owner namespaceOwner, boolean runRoute) {
        if (actor == null || actor.isBlank() || clientId == null || !clientId.matches("[a-zA-Z0-9-]{1,64}")) {
            throw new WorkspaceException(400, "INVALID_WORKSPACE_OWNER");
        }
        Lease lease;
        synchronized (leases) { lease = leases.get(runId + "/" + scope); }
        if (lease == null) throw new WorkspaceException(404, "WORKSPACE_NOT_FOUND");
        BrowserWorkspaceReply reply;
        DomainAccess synchronizeAfter = null;
        synchronized (lease) {
            if (runRoute && (!lease.allowsRun(namespaceOwner) || (lease.managedRun && !RUN_COMMANDS.contains(command.action())))) {
                throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
            }
            if (!lease.workspaceAvailable()) throw new WorkspaceException(410, "WORKSPACE_CLOSED");
            if (lease.namespaceOwner != null && !lease.namespaceOwner.equals(namespaceOwner)) throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
            lease.requireOperatorWorkspace();
            boolean owned = actor.equals(lease.actor) && clientId.equals(lease.clientId);
            if (lease.actor != null && !owned || lease.actor == null && !"take".equals(command.action())) {
                throw new WorkspaceException(409, "WORKSPACE_OWNER_CONFLICT");
            }
            org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session resetSession = null;
            try {
                boolean reset = lease.namespaceOwner != null && ("release".equals(command.action())
                        || "take".equals(command.action()) && lease.resetBeforeNextWriter);
                if (reset) {
                    resetSession = resetDomain(runId, scope, lease);
                }
                reply = lease.process.workspace(command);
            }
            catch (IllegalArgumentException unavailable) { throw new WorkspaceException(409, "WORKSPACE_ACTION_UNCONFIRMED"); }
            if (reply.error() == null) {
                if ("take".equals(command.action())) {
                    if (resetSession == null && !owned && !(lease.namespaceOwner != null && lease.actor == null && lease.domainWorkspace != null)) lease.rotateDomain();
                    lease.actor = actor;
                    lease.clientId = clientId;
                    lease.resetBeforeNextWriter = false;
                    if (resetSession != null) {
                        synchronizeAfter = adoptWriter(runId, scope, lease, resetSession, null);
                        resetSession = null;
                    }
                }
                if (reply.leaseExpiresAt() != null) lease.expiresAt = reply.leaseExpiresAt();
                if ("release".equals(command.action()) || "resume".equals(command.action())
                        && reply.authentication() != null && "resumed".equals(reply.authentication().state())) {
                    if (lease.namespaceOwner != null) {
                        lease.actor = null;
                        lease.clientId = null;
                        lease.expiresAt = 0;
                        if (resetSession != null) synchronizeAfter = adoptWriter(runId, scope, lease, resetSession, null);
                        else lease.resetBeforeNextWriter = true;
                    } else lease.revoke();
                }
                if (lease.actor != null) reply = reply.withDesktop(lease.process.desktopView(desktopBase(runId, scope, clientId)));
            }
        }
        if (synchronizeAfter != null && (lease.managedRun || lease.process.managedTargetPolicy() && "take".equals(command.action()))) {
            try { synchronizeWriter(synchronizeAfter); }
            catch (RuntimeException unconfirmed) {
                synchronizeAfter.failClosed();
                throw new WorkspaceException(409, "WORKSPACE_ACTION_UNCONFIRMED");
            }
        }
        return reply;
    }

    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session resetDomain(String run, String scope, Lease lease) {
        var session = targetSession(run, scope, lease);
        var snapshot = ownedDomains.snapshot(lease.namespaceOwner, session);
        var epoch = new org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Epoch(snapshot.epoch().bindingId(),
                Long.toString(snapshot.epoch().permanent()), Long.toString(snapshot.epoch().session()));
        var receipt = lease.process.domainReset(new org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Binding(
                lease.domainLease, lease.domainContext, lease.deadline), ++lease.domainSequence, java.util.UUID.randomUUID().toString(), epoch);
        if (!"APPLIED".equals(receipt.status())) throw new IllegalArgumentException("DOMAIN_APPLY_FAILED");
        return session;
    }

    private void synchronizeWriter(DomainAccess handle) {
        // Adoption registers the desired snapshot; obtain a native receipt before exposing the new desktop.
        var snapshot = ownedDomains.snapshot(handle.capturedOwner(), handle.capturedSession());
        if (!"APPLIED".equals(handle.apply(snapshot, null, false).status())) throw new IllegalArgumentException("DOMAIN_APPLY_FAILED");
        ownedDomains.synchronize(handle);
        handle.check();
    }

    private static BrowserWorkspaceReply failDocumentClaim(Lease lease, BrowserWorkspaceReply reply) {
        closeUnconfirmedLease(lease);
        return new BrowserWorkspaceReply("WORKSPACE_ACTION_UNCONFIRMED", reply.steps(), null, null, null, null, null, reply.recordingAuthentication(), reply.recordingBoundary());
    }

    private static void closeUnconfirmedLease(Lease lease) {
        lease.revoke();
        try { lease.process.close(); }
        catch (RuntimeException cleanupFailed) { /* The unavailable lease retains its cleanup handle and confirmed steps. */ }
    }

    private static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session targetSession(String run, String scope, Lease lease) {
        return new org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session(run, scope, lease.domainContext,
                org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE, lease.deadline);
    }

    private DomainAccess adoptWriter(String run, String scope, Lease lease,
            org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session previous, BrowserTargetPolicy.RootReceipt recordingRoot) {
        lease.domainContext = java.util.UUID.randomUUID().toString();
        lease.domainWorkspace = lease.namespaceOwner.workspace();
        lease.resetBeforeNextWriter = false;
        var next = targetSession(run, scope, lease);
        var handle = new DomainAccess(lease, lease.namespaceOwner, lease.clientId, next);
        ownedDomains.adopt(lease.namespaceOwner, previous, next, handle, recordingRoot);
        return handle;
    }

    /** A grant is bound to the current actor, tab and desktop generation; it contains no upstream credentials. */
    public DesktopAccess desktop(String runId, String scope, String actor, String clientId) {
        if (actor == null || actor.isBlank() || clientId == null || !clientId.matches("[a-zA-Z0-9-]{1,64}")) {
            throw new WorkspaceException(400, "INVALID_WORKSPACE_OWNER");
        }
        Lease lease;
        synchronized (leases) { lease = leases.get(runId + "/" + scope); }
        if (lease == null) throw new WorkspaceException(404, "WORKSPACE_NOT_FOUND");
        synchronized (lease) {
            if (!lease.process.available()) throw new WorkspaceException(410, "WORKSPACE_CLOSED");
            lease.requireOperatorWorkspace();
            if (lease.namespaceOwner != null && !lease.namespaceOwner.workspace().equals(java.util.Objects.requireNonNullElse(
                    org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext.currentAuthenticatedWorkspaceId(), ""))) {
                throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
            }
            if (!actor.equals(lease.actor) || !clientId.equals(lease.clientId)) throw new WorkspaceException(409, "WORKSPACE_OWNER_CONFLICT");
            var view = lease.process.desktopView(desktopBase(runId, scope, clientId));
            if (view == null) throw new WorkspaceException(410, "WORKSPACE_DESKTOP_CLOSED");
            var access = new DesktopAccess(lease, actor, clientId, view.sessionId());
            access.check();
            return access;
        }
    }

    private static String desktopBase(String runId, String scope, String clientId) {
        if (!runId.matches("[A-Za-z0-9_-]{1,200}") || !scope.matches("[A-Za-z0-9:_-]{1,200}")) {
            throw new WorkspaceException(400, "INVALID_WORKSPACE_OWNER");
        }
        return "/api/inspection-workflows/runs/" + runId + "/browser-workspaces/" + scope + "/desktop/" + clientId;
    }

    /** A secret-free handle to exactly one actor, tab and desktop generation. */
    public static final class DesktopAccess implements BrowserDesktopAccess {
        private final Lease lease;
        private final String actor;
        private final String clientId;
        private final String sessionId;

        private DesktopAccess(Lease lease, String actor, String clientId, String sessionId) {
            this.lease = lease;
            this.actor = actor;
            this.clientId = clientId;
            this.sessionId = sessionId;
        }

        public void check() {
            synchronized (lease) {
                if (!actor.equals(lease.actor) || !clientId.equals(lease.clientId)
                        || System.currentTimeMillis() >= lease.expiresAt || !lease.process.desktopAvailable(sessionId)) {
                    throw new WorkspaceException(410, "WORKSPACE_DESKTOP_CLOSED");
                }
            }
        }

        public HttpResponse<byte[]> read(String path, HttpClient client) throws Exception {
            check();
            return lease.process.desktopRead(sessionId, path, client);
        }

        public CompletableFuture<WebSocket> connect(HttpClient client, WebSocket.Listener listener) {
            check();
            return lease.process.desktopConnect(sessionId, client, listener);
        }

        public boolean payloadSafe(byte[] payload) {
            check();
            return lease.process.desktopPayloadSafe(sessionId, payload);
        }

        public void keepalive() {
            synchronized (lease) {
                check();
                lease.expiresAt = lease.process.desktopKeepalive(sessionId);
                check();
            }
        }

        public long keepaliveDelayMillis() {
            synchronized (lease) {
                check();
                return Math.max(100, Math.min(20_000, (lease.expiresAt - System.currentTimeMillis()) / 3));
            }
        }

        public void disconnected(WebSocket socket) { lease.process.desktopDisconnected(socket); }

        public void revoke() {
            synchronized (lease) {
                if (actor.equals(lease.actor) && clientId.equals(lease.clientId) && lease.process.revokeDesktop(sessionId)) lease.revoke();
            }
        }

        @Override public String toString() { return "BrowserDesktopAccess[redacted]"; }
    }

    /** Stable public workspace admission failure. */
    public static final class WorkspaceException extends RuntimeException {
        private final int status;

        public WorkspaceException(int status, String code) {
            super(code);
            this.status = status;
        }

        public int status() { return status; }
    }

    private static final class Lease {
        private final String reference;
        private final String url;
        private final BrowserFlowProcess process;
        private final BrowserInspectionSessions.Lease saved;
        private final BrowserInspectionLogin login;
        private final long deadline;
        private String domainContext = java.util.UUID.randomUUID().toString();
        private String domainWorkspace;
        private String actor;
        private String clientId;
        private volatile long expiresAt;
        private volatile boolean probedRecording;
        private InspectionRecordingStore.Owner namespaceOwner;
        private boolean managedRun;
        private boolean interactiveRun;
        private boolean resetBeforeNextWriter;
        private String domainLease;
        private String initialOrigin;
        private long domainSequence;

        private boolean workspaceAvailable() {
            if (!probedRecording) return process.available();
            long writerExpiry = expiresAt;
            return process.available() && (writerExpiry == 0 || System.currentTimeMillis() < writerExpiry);
        }

        private boolean allowsRun(InspectionRecordingStore.Owner owner) {
            return interactiveRun && (!managedRun || namespaceOwner.equals(owner));
        }

        private boolean allowsRecording(InspectionRecordingStore.Owner owner, String recordingReference) {
            if (managedRun) return allowsRun(owner);
            return !interactiveRun && recordingReference.equals(reference) && (namespaceOwner == null || namespaceOwner.equals(owner));
        }

        private boolean operatorWorkspaceAvailable() {
            return (!managedRun || interactiveRun) && !process.headlessReplay() && workspaceAvailable();
        }

        private void requireOperatorWorkspace() {
            if (process.headlessReplay()) throw new WorkspaceException(409, "WORKSPACE_TRANSPORT_MISMATCH");
            if (managedRun && !interactiveRun) throw new WorkspaceException(403, "BROWSER_DOMAIN_FORBIDDEN");
        }

        private void revoke() {
            rotateDomain();
            actor = null;
            clientId = null;
            expiresAt = 0;
        }

        private void rotateDomain() {
            domainContext = java.util.UUID.randomUUID().toString();
            domainWorkspace = null;
        }

        private Lease(String reference, String url, BrowserFlowProcess process, BrowserInspectionSessions.Lease saved,
                BrowserInspectionLogin login, long deadline) {
            this.reference = reference;
            this.url = url;
            this.process = process;
            this.saved = saved;
            this.login = login;
            this.deadline = deadline;
        }
    }

    private static String text(JsonObject value, String key) {
        return value.has(key) && value.get(key).isJsonPrimitive() ? value.get(key).getAsString() : "";
    }
}
