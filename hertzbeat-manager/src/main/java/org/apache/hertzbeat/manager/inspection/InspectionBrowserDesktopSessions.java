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

import com.fasterxml.jackson.annotation.JsonIgnoreType;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.manager.ui.session.UiSessionLoggedOut;
import org.apache.hertzbeat.manager.ui.session.UiSessionService;
import org.apache.hertzbeat.alert.util.CryptoUtils;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

/** Keeps live desktop authority bounded by the existing UI session and current account state. */
@Service
public class InspectionBrowserDesktopSessions {
    private final UiSessionService sessions;
    private final Map<String, Set<Guard>> active = new HashMap<>();
    private final Map<String, Instant> revoked = new HashMap<>();

    public InspectionBrowserDesktopSessions(UiSessionService sessions) { this.sessions = sessions; }

    public Guard open(String authorization, String actor) {
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) throw denied();
        String token = authorization.substring(7);
        if (!token.matches("[A-Za-z0-9._-]{1,16384}")) throw denied();
        var guard = new Guard(token, actor, CryptoUtils.sha256Hex(token));
        synchronized (active) {
            prune();
            if (revoked.containsKey(guard.fingerprint)) throw denied();
            active.computeIfAbsent(guard.fingerprint, ignored -> new HashSet<>()).add(guard);
        }
        try { guard.check(); }
        catch (RuntimeException invalid) {
            guard.close();
            throw denied();
        }
        // A later origin/upgrade rejection may never create a WebSocket session.
        CompletableFuture.delayedExecutor(5, TimeUnit.SECONDS).execute(guard::closeIfUnbound);
        return guard;
    }

    @EventListener
    public void loggedOut(UiSessionLoggedOut event) {
        Set<Guard> guards;
        synchronized (active) {
            prune();
            if (event.expiresAt() != null && event.expiresAt().isAfter(Instant.now())) revoked.put(event.tokenFingerprint(), event.expiresAt());
            guards = active.remove(event.tokenFingerprint());
        }
        if (guards != null) {
            for (var guard : guards) {
                try { guard.invalidate(); }
                catch (RuntimeException unavailable) { /* Continue revoking the other resources bound to this token. */ }
            }
        }
    }

    private void prune() { revoked.values().removeIf(expiry -> !expiry.isAfter(Instant.now())); }

    private void remove(Guard guard) {
        synchronized (active) {
            var guards = active.get(guard.fingerprint);
            if (guards == null) return;
            guards.remove(guard);
            if (guards.isEmpty()) active.remove(guard.fingerprint);
        }
    }

    private static InspectionBrowserFlows.WorkspaceException denied() {
        return new InspectionBrowserFlows.WorkspaceException(403, "WORKSPACE_SESSION_INVALID");
    }

    /** Private live authority; only the existing UI session inspector may validate it. */
    @JsonIgnoreType
    public final class Guard implements AutoCloseable {
        private transient String token;
        private final String actor;
        private final String fingerprint;
        private boolean bound;
        private boolean closed;
        private boolean revoked;
        private transient Runnable revoke;

        private Guard(String token, String actor, String fingerprint) {
            this.token = token;
            this.actor = actor;
            this.fingerprint = fingerprint;
        }

        public void check() {
            String current;
            synchronized (this) {
                if (closed) throw denied();
                current = token;
            }
            boolean authorized;
            try {
                var view = sessions.inspect(current);
                authorized = view != null && view.authenticated() && actor.equals(view.username())
                        && view.expiresAt() != null && view.expiresAt().isAfter(Instant.now())
                        && view.roles().stream().anyMatch("admin"::equalsIgnoreCase);
            } catch (RuntimeException unavailable) { authorized = false; }
            if (!authorized) {
                invalidate();
                throw denied();
            }
            synchronized (this) { if (closed) throw denied(); }
        }

        public void bind(Runnable action) {
            boolean invalid;
            boolean alreadyRevoked;
            synchronized (this) {
                invalid = closed;
                alreadyRevoked = revoked;
                if (!invalid) {
                    bound = true;
                    revoke = action;
                }
            }
            if (alreadyRevoked) action.run();
            if (invalid) throw denied();
        }

        private void invalidate() {
            Runnable action;
            synchronized (this) {
                if (revoked) return;
                revoked = true;
                closed = true;
                token = null;
                action = revoke;
                revoke = null;
            }
            remove(this);
            if (action != null) action.run();
        }

        private void closeIfUnbound() {
            synchronized (this) { if (!bound) close(); }
        }

        @Override
        public void close() {
            synchronized (this) {
                closed = true;
                token = null;
                revoke = null;
            }
            remove(this);
        }

        @Override public String toString() { return "BrowserDesktopSessionGuard[redacted]"; }
    }
}
