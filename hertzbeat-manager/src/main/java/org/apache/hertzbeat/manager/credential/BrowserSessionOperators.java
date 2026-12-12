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

package org.apache.hertzbeat.manager.credential;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import jakarta.annotation.PreDestroy;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserOperatorProcess;
import org.apache.hertzbeat.manager.inspection.BrowserDesktopAccess;
import org.apache.hertzbeat.manager.inspection.InspectionBrowserFlows.WorkspaceException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/** A separate, bounded operator pool. Scheduled inspections never wait for human input. */
@Service
public class BrowserSessionOperators {
    private static final Gson JSON = new Gson();
    private final BrowserSessionStore store;
    private final BrowserInspectionRuntimeGateway browser;
    private final Map<String, Attempt> attempts = new HashMap<>();
    private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes scopes;

    @org.springframework.beans.factory.annotation.Autowired
    public void setScopes(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes scopes) { this.scopes = scopes; }

    public synchronized Opened open(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner, String sessionId) {
        return open(owner, sessionId, null);
    }

    public synchronized Opened open(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner, String sessionId, String clientId) {
        if (clientId != null && !clientId.matches("[A-Za-z0-9-]{1,64}")) throw new IllegalArgumentException("INVALID_OPERATOR_INPUT");
        expire();
        if (scopes == null) throw new IllegalArgumentException("BROWSER_TARGET_EGRESS_UNVERIFIED");
        scopes.requireOwner(owner);
        if (!store.encryptionReady()) throw new IllegalArgumentException("CREDENTIAL_ENCRYPTION_UNAVAILABLE");
        if (attempts.size() >= 2 || attempts.values().stream().anyMatch(a -> a.sessionId.equals(sessionId))) throw new IllegalArgumentException("SESSION_BUSY");
        var session = store.get(sessionId);
        if ("REVOKED".equals(session.status())) throw new IllegalArgumentException("SESSION_REVOKED");
        String id = UUID.randomUUID().toString();
        long expires = System.currentTimeMillis() + 600_000;
        var prepared = scopes.prepare(owner, id, "operator", session.loginUrl(), expires, "session:" + sessionId);
        BrowserOperatorProcess process = null;
        try {
            process = browser.openOperator(Map.of("loginUrl", session.loginUrl(), "readyText", session.readyText(), "authOrigins", session.authOrigins()), prepared.bootstrap());
            var attempt = new Attempt(owner.principal(), sessionId, session.generation(), expires, process, owner, prepared, clientId);
            attempt.channel = new OperatorAccess(id, attempt);
            attempts.put(id, attempt);
            scopes.register(attempt.channel, prepared.snapshot());
            scopes.acknowledge(attempt.channel);
            return new Opened(id, expires);
        } catch (RuntimeException rejected) {
            var failed = attempts.get(id);
            if (failed != null) cancel(failed, id);
            else {
                try { scopes.revoke(owner, prepared.session()); }
                finally { if (process != null) process.close(); }
            }
            throw rejected;
        }
    }

    public BrowserSessionOperators(BrowserSessionStore store, BrowserInspectionRuntimeGateway browser) {
        this.store = store;
        this.browser = browser;
    }

    public synchronized Opened open(String actor, String sessionId) {
        expire();
        if (!store.encryptionReady()) throw new IllegalArgumentException("CREDENTIAL_ENCRYPTION_UNAVAILABLE");
        if (attempts.size() >= 2 || attempts.values().stream().anyMatch(a -> a.sessionId.equals(sessionId))) {
            throw new IllegalArgumentException("SESSION_BUSY");
        }
        var session = store.get(sessionId);
        if ("REVOKED".equals(session.status())) throw new IllegalArgumentException("SESSION_REVOKED");
        var process = browser.openOperator(Map.of("loginUrl", session.loginUrl(), "readyText", session.readyText(), "authOrigins", session.authOrigins()));
        String id = UUID.randomUUID().toString();
        long expires = System.currentTimeMillis() + 600_000;
        attempts.put(id, new Attempt(actor, sessionId, session.generation(), expires, process, null, null, null));
        return new Opened(id, expires);
    }

    public JsonObject command(String actor, String id, Input input) {
        return command(owned(actor, id), id, input);
    }

    public JsonObject command(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner, String id, Input input) {
        return command(owned(owner, id), id, input);
    }

    private JsonObject command(Attempt attempt, String id, Input input) {
        if (input == null || input.type() == null || !java.util.Set.of("frame", "click", "text", "key", "scroll").contains(input.type())) {
            throw new IllegalArgumentException("INVALID_OPERATOR_INPUT");
        }
        if ("frame".equals(input.type()) && !java.util.Objects.equals(attempt.clientId, input.clientId())) {
            throw new IllegalArgumentException("OPERATOR_OWNER_CONFLICT");
        }
        if (attempt.clientId != null && attempt.process.usesNativeDesktop()) {
            if (!"frame".equals(input.type())) throw new IllegalArgumentException("INVALID_OPERATOR_INPUT");
            String base = "/api/browser-sessions/operators/" + id + "/desktop/" + attempt.clientId;
            var result = new JsonObject();
            result.add("desktop", JSON.toJsonTree(attempt.process.openDesktop(base)));
            return result;
        }
        var data = new HashMap<String, Object>();
        data.put("type", input.type());
        if (input.x() != null) data.put("x", input.x());
        if (input.y() != null) data.put("y", input.y());
        if (input.text() != null) data.put("text", input.text());
        if (input.key() != null) data.put("key", input.key());
        if (input.delta() != null) data.put("delta", input.delta());
        JsonObject response = attempt.process.exchange(data);
        // The UI never receives protocol identity or a storage-state object.
        JsonObject result = new JsonObject();
        for (String field : new String[]{"image", "width", "height", "origin"}) {
            if (response.has(field)) result.add(field, response.get(field));
        }
        return result;
    }

    public BrowserDesktopAccess desktop(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner,
                                       String id, String clientId) {
        Attempt attempt;
        try { attempt = owned(owner, id); }
        catch (IllegalArgumentException missing) { throw new WorkspaceException(404, "OPERATOR_NOT_FOUND"); }
        if (attempt.clientId == null || !attempt.clientId.equals(clientId)) throw new WorkspaceException(409, "OPERATOR_OWNER_CONFLICT");
        return new BrowserSessionDesktop(attempt.process, attempt.expires, () -> attempt.retired, () -> cancel(attempt, id));
    }

    public BrowserSessionStore.View finish(String actor, String id) {
        return finish(owned(actor, id), id);
    }

    public BrowserSessionStore.View finish(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner, String id) {
        return finish(owned(owner, id), id);
    }

    private BrowserSessionStore.View finish(Attempt attempt, String id) {
        JsonObject result = attempt.process.exchange(Map.of("type", "finish"));
        try {
            store.complete(attempt.actor, attempt.sessionId, attempt.generation, result.get("storageState").toString());
            return store.get(attempt.sessionId);
        } finally { cancel(attempt, id); }
    }

    public void cancel(String actor, String id) {
        cancel(owned(actor, id), id);
    }

    public void cancel(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner, String id) {
        cancel(owned(owner, id), id);
    }

    private void cancel(Attempt attempt, String id) {
        attempt.retired = true;
        try { if (attempt.owner != null) scopes.revoke(attempt.owner, attempt.prepared.session()); }
        finally {
            attempt.process.close();
            if (attempt.process.cleaned()) synchronized (this) { attempts.remove(id, attempt); }
        }
    }

    public synchronized void revoke(String actor, String sessionId) {
        store.revoke(actor, sessionId);
        attempts.values().removeIf(attempt -> {
            if (!attempt.sessionId.equals(sessionId)) return false;
            attempt.retired = true;
            attempt.process.close();
            return attempt.process.cleaned() || attempt.process.retryCleanup();
        });
    }

    private synchronized Attempt owned(String actor, String id) {
        expire();
        Attempt attempt = attempts.get(id);
        if (attempt == null || attempt.retired || attempt.owner != null || !attempt.actor.equals(actor)) throw new IllegalArgumentException("OPERATOR_NOT_FOUND");
        return attempt;
    }


    private synchronized Attempt owned(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner, String id) {
        expire();
        Attempt attempt = attempts.get(id);
        if (attempt == null || attempt.retired || !owner.equals(attempt.owner)) throw new IllegalArgumentException("OPERATOR_NOT_FOUND");
        return attempt;
    }

    public synchronized org.apache.hertzbeat.manager.inspection.domain.BrowserDomainChannel domain(
            org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner, String id) {
        expire();
        var attempt = attempts.get(id);
        if (attempt == null || attempt.retired) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_SESSION_EXPIRED");
        if (!owner.equals(attempt.owner)) throw org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure("BROWSER_TARGET_FORBIDDEN");
        return attempt.channel;
    }

    private final class OperatorAccess implements org.apache.hertzbeat.manager.inspection.domain.BrowserDomainChannel {
        private final String id;
        private final Attempt attempt;

        private OperatorAccess(String id, Attempt attempt) {
            this.id = id;
            this.attempt = attempt;
        }

        @Override public org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session session() {
            check();
            return capturedSession();
        }

        @Override public void requireOwner(org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner) {
            if (!attempt.owner.equals(owner)) throw new IllegalArgumentException("BROWSER_TARGET_FORBIDDEN");
            check();
        }

        @Override public void check() {
            synchronized (BrowserSessionOperators.this) {
                if (attempts.get(id) != attempt || attempt.retired || System.currentTimeMillis() >= attempt.expires || !attempt.process.alive()) {
                    throw new IllegalArgumentException("BROWSER_TARGET_SESSION_EXPIRED");
                }
            }
        }

        @Override public void checkNative() { check(); }

        @Override public boolean namespace() { return true; }

        @Override public org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner capturedOwner() { return attempt.owner; }

        @Override public org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Session capturedSession() { return attempt.prepared.session(); }

        @Override public String initialOrigin() { return attempt.prepared.initialOrigin(); }

        @Override public org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply observe() {
            check();
            return attempt.process.domainPending(attempt.prepared.bootstrap().binding());
        }

        @Override public org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply apply(
                org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Snapshot snapshot, String intentId, boolean restriction, String intentDecision) {
            synchronized (attempt) {
                check();
                var epoch = new org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Epoch(snapshot.epoch().bindingId(),
                        Long.toString(snapshot.epoch().permanent()), Long.toString(snapshot.epoch().session()));
                return attempt.process.domainApply(attempt.prepared.bootstrap().binding(), ++attempt.sequence, UUID.randomUUID().toString(), epoch,
                        snapshot.allowlist(), snapshot.targetPolicy(), snapshot.documentGrants(), snapshot.denials(), intentId, intentDecision);
            }
        }

        @Override public org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy.RootReceipt rootAdmission() {
            check();
            return attempt.process.bootstrapReply().rootAdmission();
        }

        @Override public org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply.Capability capability() {
            check();
            return attempt.process.bootstrapReply().capability();
        }

        @Override public boolean failClosed() {
            cancel(attempt, id);
            return attempt.process.cleaned();
        }
    }

    @Scheduled(fixedDelay = 10_000)
    public synchronized void expire() {
        BrowserOperatorProcess.reapStartupCleanup();
        long now = System.currentTimeMillis();
        attempts.values().removeIf(attempt -> {
            if (!attempt.retired && attempt.expires > now && attempt.process.alive()) return false;
            attempt.retired = true;
            attempt.process.close();
            return attempt.process.cleaned() || attempt.process.retryCleanup();
        });
    }

    @PreDestroy
    public synchronized void close() {
        attempts.values().forEach(attempt -> attempt.process.close());
        attempts.clear();
    }

    /** Opaque, owner-bound interaction handle; not a bearer credential. */
    public record Opened(String id, long expiresAt) { }

    /** Text is transient and must never be logged or retained. */
    public record Input(String type, Double x, Double y, String text, String key, Double delta, String clientId) {
        public Input(String type, Double x, Double y, String text, String key, Double delta) { this(type, x, y, text, key, delta, null); }

        @Override public String toString() { return "OperatorInput[REDACTED]"; }
    }

    private static final class Attempt {
        private final String actor;
        private final String sessionId;
        private final int generation;
        private final long expires;
        private final BrowserOperatorProcess process;
        private final String clientId;
        private final org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner;
        private final org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes.Prepared prepared;
        private org.apache.hertzbeat.manager.inspection.domain.BrowserDomainChannel channel;
        private long sequence = 1;
        private volatile boolean retired;

        private Attempt(String actor, String sessionId, int generation, long expires, BrowserOperatorProcess process,
                org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner owner,
                org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes.Prepared prepared, String clientId) {
            this.actor = actor;
            this.sessionId = sessionId;
            this.generation = generation;
            this.expires = expires;
            this.process = process;
            this.clientId = clientId;
            this.owner = owner;
            this.prepared = prepared;
        }
    }
}
