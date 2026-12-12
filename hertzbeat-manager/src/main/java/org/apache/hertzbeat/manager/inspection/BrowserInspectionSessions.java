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

import com.google.gson.JsonObject;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionLogin;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionSession;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.manager.credential.BrowserSessionStore;
import org.springframework.stereotype.Service;

/** Admission, one automatic login, generation-safe invalidation. Graphon sees references and safe outcomes only. */
@Service
public class BrowserInspectionSessions {
    private final BrowserSessionStore store;
    private final BrowserInspectionCredentialResolver credentials;
    private final Set<String> active = ConcurrentHashMap.newKeySet();

    public BrowserInspectionSessions(BrowserSessionStore store, BrowserInspectionCredentialResolver credentials) {
        this.store = store;
        this.credentials = credentials;
    }

    public Lease acquire(String id, String target, String runId) {
        if (id == null || id.isBlank()) return null;
        if (!active.add(id)) throw new IllegalArgumentException("SESSION_BUSY");
        try {
            var metadata = store.get(id);
            if (!metadata.credentialRef().isBlank()) credentials.authorize(metadata.credentialRef(), metadata.credentialBindingRef(), target);
            var state = store.state(id, target);
            var view = state.view();
            var locators = new JsonObject();
            locators.addProperty("mode", "ai");
            locators.addProperty("readyText", view.readyText());
            // A valid saved session does not require releasing or even decrypting a password.
            var login = view.credentialRef().isBlank() ? null
                    : BrowserInspectionLogin.deferred(target, "ai", "", "", "", view.readyText(), actualOrigin ->
                        credentials.resolve(view.credentialRef(), view.credentialBindingRef(), target, locators, runId).release(actualOrigin));
            var generation = new AtomicInteger(view.generation());
            var session = new BrowserInspectionSession(view.loginUrl(), view.readyText(), state.storageState(), value -> {
                store.complete("inspection:" + runId, id, generation.get(), value);
                generation.incrementAndGet();
            });
            return new Lease(id, generation, login, session);
        } catch (RuntimeException failure) {
            active.remove(id);
            throw failure;
        }
    }

    /** Confined to one action invocation. Closing always frees admission, including cancellation. */
    public final class Lease implements AutoCloseable {
        private final String id;
        private final AtomicInteger generation;
        private final BrowserInspectionLogin login;
        private final BrowserInspectionSession session;

        private Lease(String id, AtomicInteger generation, BrowserInspectionLogin login, BrowserInspectionSession session) {
            this.id = id;
            this.generation = generation;
            this.login = login;
            this.session = session;
        }

        public BrowserInspectionLogin login() { return login; }

        public BrowserInspectionSession session() { return session; }

        public void finish(BrowserVisualResult result) {
            if (Set.of("AUTH_REQUIRED", "AUTH_EXPIRED", "AUTHENTICATION_FAILURE", "LOGIN_HUMAN_REQUIRED", "LOGIN_FAILED",
                    "LOGIN_TIMEOUT", "LOGIN_FIELDS_INVALID", "LOGIN_ELEMENT_NOT_FOUND", "CREDENTIAL_RELEASE_DENIED",
                    "LOGIN_NETWORK_ORIGIN_BLOCKED", "CREDENTIAL_ORIGIN_MISMATCH", "LOGIN_SENSITIVE_CONTENT", "LOGIN_DISCOVERY_STALE").contains(String.valueOf(result.failureKind()))) {
                boolean lostAfterLogin = "AUTH_EXPIRED".equals(result.failureKind()) && result.steps().stream()
                        .anyMatch(step -> "login".equals(step.type()) && "PASSED".equals(step.status()));
                store.invalidate(id, generation.get(), lostAfterLogin ? "LOGIN_FAILED" : result.failureKind());
            } else if (result.steps().stream().anyMatch(step -> ("login".equals(step.type()) || "session-reuse".equals(step.type())) && "PASSED".equals(step.status()))) {
                store.checked(id, generation.get());
            }
        }

        @Override public void close() { active.remove(id); }

        @Override public String toString() { return "BrowserSessionLease[REDACTED]"; }
    }
}
