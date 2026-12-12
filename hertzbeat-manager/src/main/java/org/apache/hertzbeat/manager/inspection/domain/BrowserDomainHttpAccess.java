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

import com.usthe.sureness.util.SurenessContextHolder;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Supplier;
import org.apache.hertzbeat.alert.util.CryptoUtils;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.manager.ui.session.UiSessionLoggedOut;
import org.apache.hertzbeat.manager.ui.session.UiSessionService;
import org.apache.hertzbeat.manager.ui.session.UiSessionView;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

/** Fresh UI-account and authenticated workspace checks for this namespace only. */
@Component
public class BrowserDomainHttpAccess implements BrowserDomainPolicyService.Permissions {
    private final UiSessionService sessions;
    private final ThreadLocal<BrowserDomainChannel> binding = new ThreadLocal<>();
    private final Map<String, Instant> revoked = new HashMap<>();

    public BrowserDomainHttpAccess(UiSessionService sessions) { this.sessions = sessions; }

    public Owner owner() {
        var current = authenticated();
        // This is the existing workbench's technical guard, shared by session decisions and permanent rules.
        if (!current.roles().contains("admin")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "BROWSER_DOMAIN_WORKBENCH_REQUIRED");
        }
        return new Owner(current.username(), AuthTokenRequestContext.currentAuthenticatedWorkspaceId());
    }

    public <T> T within(BrowserDomainChannel access, Supplier<T> action) {
        if (binding.get() != null) throw new IllegalStateException("BROWSER_DOMAIN_BINDING_INVALID");
        binding.set(access);
        try { return action.get(); }
        finally { binding.remove(); }
    }

    public BrowserDomainChannel currentBinding(Owner owner, BrowserDomainPolicy.Session session) {
        requireSession(owner, session);
        return binding.get();
    }

    @Override public void requireSession(Owner owner, BrowserDomainPolicy.Session session) {
        if (!owner().equals(owner)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "BROWSER_DOMAIN_FORBIDDEN");
        BrowserDomainChannel access = binding.get();
        if (access == null) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "BROWSER_DOMAIN_FORBIDDEN");
        access.requireOwner(owner);
        if (!access.session().equals(session) || !CommonConstants.MAIN_COLLECTOR_NODE.equals(session.collector())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "BROWSER_DOMAIN_FORBIDDEN");
        }
    }

    @Override public void requireWorkbenchAccess(Owner owner, String collector) {
        if (!owner().equals(owner) || !CommonConstants.MAIN_COLLECTOR_NODE.equals(collector)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "BROWSER_DOMAIN_FORBIDDEN");
        }
    }

    @EventListener
    public void loggedOut(UiSessionLoggedOut event) {
        synchronized (revoked) {
            revoked.values().removeIf(expiry -> !expiry.isAfter(Instant.now()));
            if (event.expiresAt() != null && event.expiresAt().isAfter(Instant.now())) {
                revoked.put(event.tokenFingerprint(), event.expiresAt());
            }
        }
    }

    private UiSessionView authenticated() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attributes)) throw unauthenticated();
        var request = attributes.getRequest();
        if (request.getQueryString() != null && !request.getQueryString().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BROWSER_DOMAIN_REQUEST_INVALID");
        }
        String authorization = request.getHeader("Authorization");
        if (authorization == null || !authorization.startsWith("Bearer ")) throw unauthenticated();
        String token = authorization.substring(7);
        var current = sessions.inspect(token);
        synchronized (revoked) {
            revoked.values().removeIf(expiry -> !expiry.isAfter(Instant.now()));
            if (revoked.containsKey(CryptoUtils.sha256Hex(token))) throw unauthenticated();
        }
        var subject = SurenessContextHolder.getBindSubject();
        if (!current.authenticated() || current.expiresAt() == null || !current.expiresAt().isAfter(Instant.now())
                || subject == null || !current.username().equals(subject.getPrincipal())) throw unauthenticated();
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenScopes.normalizeWorkspaceId(current.workspaceId()))
                || AuthTokenRequestContext.currentWorkspaceId() != null && !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())
                || AuthTokenRequestContext.currentCollectorId() != null) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "BROWSER_DOMAIN_FORBIDDEN");
        }
        return current;
    }

    private static ResponseStatusException unauthenticated() {
        return new ResponseStatusException(HttpStatus.UNAUTHORIZED, "BROWSER_DOMAIN_AUTHENTICATION_REQUIRED");
    }
}
