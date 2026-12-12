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

import static org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE;
import static org.apache.hertzbeat.manager.controller.BrowserDomainPolicyHttp.CLIENT_HEADER;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.usthe.sureness.matcher.DefaultPathRoleMatcher;
import com.usthe.sureness.matcher.PathTreeProvider;
import com.usthe.sureness.mgt.SecurityManager;
import com.usthe.sureness.processor.support.JwtProcessor;
import com.usthe.sureness.subject.Subject;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.subject.creater.JwtSubjectJakartaServletCreator;
import com.usthe.sureness.util.JsonWebTokenUtil;
import com.usthe.sureness.util.SurenessContextHolder;
import jakarta.servlet.http.Cookie;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.config.ApiTokenValidationFilter;
import org.apache.hertzbeat.manager.config.SurenessSpring7ServletFilter;
import org.apache.hertzbeat.manager.controller.BrowserDomainPolicyController;
import org.apache.hertzbeat.manager.dao.AuthTokenDao;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainApprovals;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicyConfiguration;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicyService;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicyStore;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainTransport;
import org.apache.hertzbeat.manager.service.impl.AccountServiceImpl;
import org.apache.hertzbeat.manager.setup.identity.AccountCredentialVerifier;
import org.apache.hertzbeat.manager.setup.identity.IdentityPasswordPolicy;
import org.apache.hertzbeat.manager.setup.identity.VersionedAccount;
import org.apache.hertzbeat.manager.ui.session.UiSessionCookieAuthenticationFilter;
import org.apache.hertzbeat.manager.ui.session.UiSessionCookieManager;
import org.apache.hertzbeat.manager.ui.session.UiSessionService;
import org.apache.hertzbeat.manager.ui.session.UiSessionLoggedOut;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Real JWT/cookie/account validation and MockMvc requests against isolated H2 stores; no native browser is started. */
class BrowserDomainPolicyHttpTest {
    private static final String ORIGIN = "https://identity.example:443";
    private static final String RULES = "/api/browser-domain-policies/" + MAIN_COLLECTOR_NODE + "/rules";

    @AfterEach
    void clear() {
        SurenessContextHolder.clear();
        AuthTokenRequestContext.clear();
    }

    @Test
    void defaultTransportShowsUnsupportedAndCannotApproveEvenWithPermanentAllowRule() throws Exception {
        var fixture = new Fixture(true);
        var doc = fixture.document("alice", "workspace-a");
        var response = fixture.get(doc);
        assertEquals(200, response.getStatus());
        assertEquals("no-store", response.getHeader("Cache-Control"));
        assertEquals("UNSUPPORTED", data(response).get("status").getAsString());
        assertEquals("UNVERIFIED", data(response).get("capability").getAsString());
        assertTrue(data(response).getAsJsonArray("pending").isEmpty());
        assertEquals(409, fixture.decide(doc, UUID.randomUUID().toString(), "ALLOW").getStatus());
        assertEquals(200, fixture.rule("admin", "workspace-a", "PUT", 0, "ALLOW").getStatus());
        assertEquals("UNSUPPORTED", data(fixture.get(doc)).get("status").getAsString());
        assertEquals(1, data(fixture.get(doc)).get("policyRevision").getAsInt());
        String json = response.getContentAsString();
        for (String privateField : List.of("contextId", "bindingId", "executorClient", "token", "actor", "scope")) {
            assertFalse(json.contains(privateField));
        }
    }

    @Test
    void serverNavigationEventsAreTheOnlySourceOfPendingAndDecisionsCannotSupplyOrigins() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        var pending = data(fixture.get(doc));
        assertEquals("READY", pending.get("status").getAsString());
        var request = pending.getAsJsonArray("pending").get(0).getAsJsonObject();
        assertEquals(ORIGIN, request.get("origin").getAsString());
        assertEquals("POPUP", request.get("kind").getAsString());
        String id = request.get("requestId").getAsString();
        assertEquals(400, fixture.perform(doc, MockMvcRequestBuilders.post(base(doc) + "/decisions/" + id)
                .contentType("application/json").content("{\"decision\":\"ALLOW\",\"origin\":\"https://unrelated.example\"}")).getStatus());
        assertEquals(200, fixture.decide(doc, id, "ALLOW").getStatus());
        assertEquals("WAITING", data(fixture.get(doc)).get("status").getAsString());
        assertEquals(410, fixture.decide(doc, id, "DENY").getStatus());
        assertEquals(405, fixture.perform(doc, MockMvcRequestBuilders.post(base(doc) + "/pending")
                .contentType("application/json").content("{\"origin\":\"https://unrelated.example\"}")).getStatus());
    }

    @Test
    void currentWriterOtherUsersAndOtherWorkspacesCannotReadOrDecideTheOwnersPending() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        assertEquals(403, fixture.perform(doc.withClient(UUID.randomUUID().toString()),
                MockMvcRequestBuilders.get(base(doc) + "/pending")).getStatus());
        assertEquals(404, fixture.perform(doc.withOwner("bob", "workspace-a"),
                MockMvcRequestBuilders.get(base(doc) + "/pending")).getStatus());
        assertEquals(404, fixture.perform(doc.withOwner("alice", "workspace-b"),
                MockMvcRequestBuilders.get(base(doc) + "/pending")).getStatus());
        assertEquals(403, fixture.decide(doc.withClient(UUID.randomUUID().toString()), request, "ALLOW").getStatus());
        assertEquals(1, data(fixture.get(doc)).getAsJsonArray("pending").size());
    }

    @Test
    void transferringTheWriterRotatesPolicyGenerationButLegitimateRefreshDoesNot() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        String before = fixture.context(doc);
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        var current = fixture.recordings.get(doc.owner(), doc.id());
        fixture.runtime.claim(doc.owner(), doc.id(), current.revision(), doc.client());
        assertEquals(before, fixture.context(doc));
        String replacement = UUID.randomUUID().toString();
        current = fixture.recordings.get(doc.owner(), doc.id());
        fixture.runtime.claim(doc.owner(), doc.id(), current.revision(), replacement);
        var next = doc.withClient(replacement);
        assertNotEquals(before, fixture.context(next));
        assertEquals(403, fixture.get(doc).getStatus());
        assertEquals("WAITING", data(fixture.get(next)).get("status").getAsString());
        assertEquals(410, fixture.decide(next, request, "ALLOW").getStatus());
    }

    @Test
    void secondDocumentsCannotBorrowAnotherDocumentsRunEvenForTheSamePrincipal() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        var forged = fixture.draft(doc.owner(), doc.run());
        assertEquals(410, fixture.get(forged).getStatus());
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> fixture.runtime.command(forged.owner(),
                forged.id(), forged.client(), "root", new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "take", null)));
        var current = fixture.recordings.get(forged.owner(), forged.id());
        fixture.runtime.edit(forged.owner(), forged.id(), new InspectionRecordingStore.Edit(
                current.revision(), forged.client(), "[]", "", "root"));
        assertEquals(403, fixture.get(forged).getStatus());
        assertEquals(200, fixture.get(doc).getStatus());
    }

    @Test
    void expiredPendingClosedScopesAndRestartedBindingsCannotAcceptOldDecisions() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        fixture.clock.offset += 120001;
        assertEquals("WAITING", data(fixture.get(doc)).get("status").getAsString());
        assertEquals(410, fixture.decide(doc, request, "ALLOW").getStatus());
        doc.process().available.set(false);
        assertEquals(410, fixture.get(doc).getStatus());
        fixture.flows.closeScope(doc.run(), "root");
        fixture.runtime.resetBinding(doc.id());
        assertEquals(410, fixture.get(doc).getStatus());
        var fresh = fixture.document("alice", "workspace-a");
        assertEquals(410, fixture.decide(fresh, request, "ALLOW").getStatus());
    }

    @Test
    void cancelledAndExpiredIntentsStayLiveAndSyncedDoesNotClaimNavigation() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        fixture.transport.events.clear();
        var stale = fixture.decide(doc, request, "ALLOW");
        assertEquals(410, stale.getStatus());
        assertTrue(stale.getContentAsString().contains("BROWSER_DOMAIN_INTENT_STALE"));
        assertTrue(doc.process().available.get());
        assertEquals("WAITING", data(fixture.get(doc)).get("status").getAsString());
        fixture.transport.events.put(fixture.context(doc), List.of(new BrowserDomainTransport.NavigationIntent(
                UUID.randomUUID().toString(), ORIGIN, BrowserDomainPolicy.Navigation.POPUP, fixture.clock.millis() + 30000)));
        request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        fixture.clock.offset += 30000;
        var expired = fixture.decide(doc, request, "ALLOW");
        assertEquals(410, expired.getStatus());
        assertTrue(expired.getContentAsString().contains("BROWSER_DOMAIN_INTENT_EXPIRED"));
        assertTrue(doc.process().available.get());
        fixture.event(doc, ORIGIN);
        request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        fixture.transport.applicationStatus = "SYNCED";
        var synced = data(fixture.decide(doc, request, "ALLOW"));
        assertEquals("ALLOW", synced.get("outcome").getAsString());
        assertEquals("BROWSER_DOMAIN_POLICY_SYNCED", synced.get("code").getAsString());
        assertTrue(doc.process().available.get());
    }

    @Test
    void staleNativeReceiptDoesNotLeaveAnUnappliedSessionAllow() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        fixture.transport.applicationStatus = "STALE_INTENT";
        var stale = fixture.decide(doc, request, "ALLOW");
        assertEquals(410, stale.getStatus());
        assertTrue(stale.getContentAsString().contains("BROWSER_DOMAIN_INTENT_STALE"));
        assertTrue(doc.process().available.get());
        fixture.event(doc, ORIGIN);
        assertEquals("READY", data(fixture.get(doc)).get("status").getAsString());
    }

    @Test
    void unsupportedOrHardDeniedTransportCannotConsumeAnExistingApprovalRequest() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        for (var capability : List.of(BrowserDomainPolicy.Capability.UNVERIFIED, BrowserDomainPolicy.Capability.HARD_DENY)) {
            fixture.transport.capability = capability;
            assertEquals("UNSUPPORTED", data(fixture.get(doc)).get("status").getAsString());
            assertEquals(409, fixture.decide(doc, request, "ALLOW").getStatus());
            assertEquals(409, fixture.decide(doc, request, "DENY").getStatus());
        }
        fixture.transport.capability = BrowserDomainPolicy.Capability.VERIFIED;
        assertEquals("DENY", data(fixture.decide(doc, request, "DENY")).get("outcome").getAsString());
    }

    @Test
    void workbenchCrudUsesAuthenticatedWorkspaceCurrentRolesAndDurableCas() throws Exception {
        var fixture = new Fixture(false);
        assertEquals(200, fixture.rule("alice", "workspace-a", "PUT", 0, "DENY").getStatus());
        assertEquals(409, fixture.rule("admin", "workspace-a", "PUT", 0, "ALLOW").getStatus());
        var other = fixture.mvc.perform(MockMvcRequestBuilders.get(RULES).header("Authorization",
                "Bearer " + fixture.token("admin", "workspace-b"))).andReturn().getResponse();
        assertEquals(0, data(other).get("revision").getAsInt());
        assertEquals(403, fixture.mvc.perform(MockMvcRequestBuilders.get(RULES.replace(MAIN_COLLECTOR_NODE, "online-other"))
                .header("Authorization", "Bearer " + fixture.token("admin", "workspace-a"))).andReturn().getResponse().getStatus());
        assertEquals(200, fixture.rule("bob", "workspace-a", "DELETE", 1, "DENY").getStatus());
        var restored = fixture.mvc.perform(MockMvcRequestBuilders.get(RULES).header("Authorization",
                "Bearer " + fixture.token("admin", "workspace-a"))).andReturn().getResponse();
        assertEquals(2, data(restored).get("revision").getAsInt());
        assertTrue(data(restored).getAsJsonObject("origins").isEmpty());
        assertEquals(1, fixture.sql.queryForObject("select count(*) from hzb_browser_domain_policy", Integer.class));
    }

    @Test
    void workbenchCallersShareSessionAndPermanentCapabilitiesWhileOtherPrincipalsRemainFenced() throws Exception {
        var fixture = new Fixture(false);
        for (String actor : List.of("alice", "bob")) {
            var doc = fixture.document(actor, "workspace-a");
            fixture.event(doc, "https://login-" + actor + ".example:443");
            String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
            assertEquals("DENY", data(fixture.decide(doc, request, "DENY")).get("outcome").getAsString());
            int revision = "alice".equals(actor) ? 0 : 1;
            assertEquals(200, fixture.rule(actor, "workspace-a", "PUT", revision, "ALLOW").getStatus());
            assertEquals(403, fixture.get(doc.withOwner("outside", "workspace-a")).getStatus());
            assertEquals(403, fixture.rule("outside", "workspace-a", "PUT", revision + 1, "DENY").getStatus());
        }
        assertEquals(1, fixture.sql.queryForObject("select count(*) from hzb_browser_domain_policy", Integer.class));
    }

    @Test
    void httpRulesAndPendingExposeOnlyTheCanonicalDnsPermissionFamily() throws Exception {
        var fixture = new Fixture(false);
        var saved = fixture.mvc.perform(MockMvcRequestBuilders.put(RULES)
                .header("Authorization", "Bearer " + fixture.token("alice", "workspace-a")).contentType("application/json")
                .content("{\"origin\":\"https://identity.example.:443\",\"decision\":\"ALLOW\",\"expectedRevision\":0}"))
                .andReturn().getResponse();
        assertEquals(1, data(saved).getAsJsonObject("origins").size());
        assertTrue(data(saved).getAsJsonObject("origins").has(ORIGIN));
        var removed = fixture.mvc.perform(MockMvcRequestBuilders.delete(RULES)
                .header("Authorization", "Bearer " + fixture.token("bob", "workspace-a")).contentType("application/json")
                .content("{\"origin\":\"https://identity.example.:443\",\"expectedRevision\":1}")).andReturn().getResponse();
        assertTrue(data(removed).getAsJsonObject("origins").isEmpty());
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, "https://identity.example.:443");
        assertEquals(ORIGIN, data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("origin").getAsString());
    }

    @Test
    void permanentDecisionsResolveExistingPendingAndCannotBeOverriddenByTheOldRequest() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        assertEquals(200, fixture.rule("admin", "workspace-a", "PUT", 0, "DENY").getStatus());
        assertEquals(410, fixture.decide(doc, request, "ALLOW").getStatus());
        assertTrue(data(fixture.get(doc)).getAsJsonArray("pending").isEmpty());
    }

    @Test
    void strictJsonRejectsUnknownDuplicateCoercedAndOversizedFieldsWithoutConsumingPending() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        String request = data(fixture.get(doc)).getAsJsonArray("pending").get(0).getAsJsonObject().get("requestId").getAsString();
        for (String body : List.of("{\"decision\":0}", "{\"decision\":null}", "{\"decision\":\"ALLOW\",\"decision\":\"DENY\"}",
                "{\"decision\":\"ALLOW\",\"actor\":\"admin\"}", "{'decision':'ALLOW'}", "{\"decision\":\"" + "x".repeat(8200) + "\"}")) {
            var response = fixture.perform(doc, MockMvcRequestBuilders.post(base(doc) + "/decisions/" + request)
                    .contentType("application/json").content(body));
            assertEquals(body.length() > 8192 ? 413 : 400, response.getStatus());
            assertFalse(response.getContentAsString().contains("8200"));
        }
        for (String revision : List.of("\"0\"", "0.1", "1e0", "-1", "9223372036854775808", "null")) {
            assertEquals(400, fixture.mvc.perform(MockMvcRequestBuilders.put(RULES)
                    .header("Authorization", "Bearer " + fixture.token("admin", "workspace-a")).contentType("application/json")
                    .content("{\"origin\":\"" + ORIGIN + "\",\"decision\":\"ALLOW\",\"expectedRevision\":" + revision + "}"))
                    .andReturn().getResponse().getStatus());
        }
        assertEquals("DENY", data(fixture.decide(doc, request, "DENY")).get("outcome").getAsString());
        assertEquals(0, fixture.sql.queryForObject("select count(*) from hzb_browser_domain_policy", Integer.class));
    }

    @Test
    void logoutAndRefreshRevokeOnlyThatTokensApprovalAccessIncludingBeforeBindingRegistration() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        String first = fixture.token("alice", "workspace-a");
        fixture.access.loggedOut(UiSessionLoggedOut.forToken(first));
        assertEquals(401, fixture.mvc.perform(MockMvcRequestBuilders.get(base(doc) + "/pending")
                .header(CLIENT_HEADER, doc.client()).header("Authorization", "Bearer " + first)).andReturn().getResponse().getStatus());
        String otherBrowser = JsonWebTokenUtil.issueJwt("alice", 7200L, List.of("admin"), new java.util.HashMap<>(Map.of(
                AuthTokenScopes.CLAIM_TOKEN_SCOPE, AuthTokenScopes.UI_SESSION, AuthTokenScopes.CLAIM_WORKSPACE_ID,
                "workspace-a", "credentialVersion", 1L)));
        assertEquals(200, fixture.mvc.perform(MockMvcRequestBuilders.get(base(doc) + "/pending")
                .header(CLIENT_HEADER, doc.client()).header("Authorization", "Bearer " + otherBrowser)).andReturn().getResponse().getStatus());
    }

    @Test
    void missingForgedExpiredDisabledAndOldCredentialTokensFailBeforeDomainStateIsRead() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        assertEquals(401, fixture.mvc.perform(MockMvcRequestBuilders.get(base(doc) + "/pending")
                .header(CLIENT_HEADER, doc.client())).andReturn().getResponse().getStatus());
        assertEquals(401, fixture.mvc.perform(MockMvcRequestBuilders.get(base(doc) + "/pending")
                .header(CLIENT_HEADER, doc.client()).header("Authorization", "Bearer not-a-signed-token"))
                .andReturn().getResponse().getStatus());
        String old = fixture.token("alice", "workspace-a");
        String expired = JsonWebTokenUtil.issueJwt("alice", -1L, List.of("admin"), new java.util.HashMap<>(Map.of(
                AuthTokenScopes.CLAIM_TOKEN_SCOPE, AuthTokenScopes.UI_SESSION, AuthTokenScopes.CLAIM_WORKSPACE_ID,
                "workspace-a", "credentialVersion", 1L)));
        assertEquals(401, fixture.mvc.perform(MockMvcRequestBuilders.get(base(doc) + "/pending")
                .header(CLIENT_HEADER, doc.client()).header("Authorization", "Bearer " + expired)).andReturn().getResponse().getStatus());
        fixture.sql.update("update domain_test_account set credential_version=2 where name='alice'");
        var response = fixture.mvc.perform(MockMvcRequestBuilders.get(base(doc) + "/pending")
                .header(CLIENT_HEADER, doc.client()).header("Authorization", "Bearer " + old)).andReturn().getResponse();
        assertEquals(401, response.getStatus());
        assertFalse(response.getContentAsString().contains(old));
        fixture.sql.update("update domain_test_account set credential_version=1,disabled=true where name='alice'");
        assertEquals(401, fixture.get(doc).getStatus());
        fixture.sql.update("update domain_test_account set disabled=false,roles='[]' where name='alice'");
        assertEquals(401, fixture.get(doc).getStatus());
    }

    @Test
    void crossSiteCookieMutationAndWorkspaceSpoofingAreRejectedByTheExistingBoundaries() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        assertEquals(403, fixture.mvc.perform(MockMvcRequestBuilders.post(base(doc) + "/decisions/" + UUID.randomUUID())
                .header(CLIENT_HEADER, doc.client()).cookie(new Cookie("hertzbeat_ui_access",
                        fixture.token("alice", "workspace-a"))).header("Origin", "https://untrusted.example")
                .header("Sec-Fetch-Site", "cross-site").contentType("application/json").content("{\"decision\":\"ALLOW\"}"))
                .andReturn().getResponse().getStatus());
        assertEquals(403, fixture.perform(doc, MockMvcRequestBuilders.get(base(doc) + "/pending")
                .header(AuthTokenScopes.WORKSPACE_ID_HEADER, "workspace-b")).getStatus());
        assertEquals(400, fixture.perform(doc, MockMvcRequestBuilders.get(base(doc) + "/pending").queryParam("origin", ORIGIN)).getStatus());
    }

    @Test
    void permanentRuleUpdateDoesNotWaitForTheDocumentOrDomainLockAndPendingReadsTheNewDeny() throws Exception {
        var fixture = new Fixture(false);
        var doc = fixture.document("alice", "workspace-a");
        fixture.event(doc, ORIGIN);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        fixture.transport.inspectAction = () -> {
            entered.countDown();
            try {
                if (!release.await(3, TimeUnit.SECONDS)) throw new IllegalStateException("TEST_WAIT_EXPIRED");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("TEST_INTERRUPTED");
            }
        };
        try (var pool = Executors.newFixedThreadPool(2)) {
            var pending = pool.submit(() -> fixture.get(doc));
            try {
                assertTrue(entered.await(2, TimeUnit.SECONDS));
                var update = pool.submit(() -> fixture.rule("admin", "workspace-a", "PUT", 0, "DENY"));
                assertEquals(200, update.get(2, TimeUnit.SECONDS).getStatus());
            } finally { release.countDown(); }
            var response = pending.get(2, TimeUnit.SECONDS);
            assertEquals(200, response.getStatus());
            assertEquals("WAITING", data(response).get("status").getAsString());
            assertEquals(1, data(response).get("policyRevision").getAsInt());
        }
    }

    @Test
    void chunkedAndMisleadingLengthsReadAtMostTheWireLimitPlusOneBeforeRejectingWithoutCallingApprovals() throws Exception {
        var approvals = mock(BrowserDomainApprovals.class);
        var mvc = MockMvcBuilders.standaloneSetup(new BrowserDomainPolicyController(approvals)).build();
        for (String method : List.of("POST", "PUT", "DELETE")) {
            for (long length : List.of(-1L, 1L, 1000000L)) {
                var stream = new CountedInput(null, 1000000);
                var response = mvc.perform(context -> {
                    String uri = "POST".equals(method) ? "/api/browser-domain-approvals/recordings/"
                            + UUID.randomUUID() + "/decisions/" + UUID.randomUUID() : RULES;
                    var request = new org.springframework.mock.web.MockHttpServletRequest(context, method, uri) {
                        @Override public long getContentLengthLong() { return length; }

                        @Override public int getContentLength() { return (int) length; }

                        @Override public jakarta.servlet.ServletInputStream getInputStream() { return stream; }
                    };
                    request.setContentType("application/json");
                    request.addHeader(CLIENT_HEADER, UUID.randomUUID().toString());
                    request.addHeader("Transfer-Encoding", "chunked");
                    return request;
                }).andReturn().getResponse();
                assertTrue(stream.count <= 8193, () -> "Application read bytes: " + stream.count);
                assertEquals(413, response.getStatus());
                assertEquals(length > 8192 ? 0 : 8193, stream.count);
                assertFalse(stream.isFinished());
                assertTrue(response.getContentAsString().contains("BROWSER_DOMAIN_REQUEST_TOO_LARGE"));
            }
        }
        org.mockito.Mockito.verifyNoInteractions(approvals);
    }

    @Test
    void malformedUtf8IsRejectedBeforeJsonParsingAndBeforeCallingApprovals() throws Exception {
        var approvals = mock(BrowserDomainApprovals.class);
        var mvc = MockMvcBuilders.standaloneSetup(new BrowserDomainPolicyController(approvals)).build();
        byte[] prefix = "{\"origin\":\"https://".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        byte[] suffix = ".example\",\"decision\":\"ALLOW\",\"expectedRevision\":0}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        byte[] payload = new byte[prefix.length + suffix.length + 2];
        System.arraycopy(prefix, 0, payload, 0, prefix.length);
        payload[prefix.length] = (byte) 0xc3;
        payload[prefix.length + 1] = 0x28;
        System.arraycopy(suffix, 0, payload, prefix.length + 2, suffix.length);
        var stream = new CountedInput(payload, payload.length);
        var response = mvc.perform(context -> {
            var request = new org.springframework.mock.web.MockHttpServletRequest(context, "PUT", RULES) {
                @Override public long getContentLengthLong() { return -1; }

                @Override public jakarta.servlet.ServletInputStream getInputStream() { return stream; }
            };
            request.setContentType("application/json");
            return request;
        }).andReturn().getResponse();
        assertEquals(400, response.getStatus());
        assertEquals(payload.length, stream.count);
        org.mockito.Mockito.verifyNoInteractions(approvals);
    }

    private static String base(Document doc) { return "/api/browser-domain-approvals/recordings/" + doc.id(); }

    private static JsonObject data(MockHttpServletResponse response) throws Exception {
        assertEquals(200, response.getStatus(), response.getContentAsString());
        return JsonParser.parseString(response.getContentAsString()).getAsJsonObject().getAsJsonObject("data");
    }

    private static final class CountedInput extends jakarta.servlet.ServletInputStream {
        private final byte[] bytes;
        private final int total;
        private int count;

        private CountedInput(byte[] bytes, int total) {
            this.bytes = bytes;
            this.total = total;
        }

        @Override public int read() {
            if (count >= total) return -1;
            return bytes == null ? advance() : bytes[count++] & 255;
        }

        private int advance() {
            count++;
            return 'x';
        }

        @Override public int read(byte[] buffer, int offset, int length) {
            if (count >= total) return -1;
            int amount = Math.min(length, total - count);
            if (bytes == null) java.util.Arrays.fill(buffer, offset, offset + amount, (byte) 'x');
            else System.arraycopy(bytes, count, buffer, offset, amount);
            count += amount;
            return amount;
        }

        @Override public boolean isFinished() { return count >= total; }

        @Override public boolean isReady() { return true; }

        @Override public void setReadListener(jakarta.servlet.ReadListener listener) { throw new UnsupportedOperationException("SYNCHRONOUS_ONLY"); }
    }

    record Process(BrowserFlowProcess process, AtomicBoolean available) { }

    record Document(String id, String client, String run, InspectionRecordingStore.Owner owner, Process process) {
        Document withClient(String replacement) { return new Document(id, replacement, run, owner, process); }

        Document withOwner(String actor, String workspace) { return new Document(id, client, run, new InspectionRecordingStore.Owner(actor, workspace), process); }
    }

    static final class Fixture {
        final JdbcTemplate sql;
        final InspectionRecordingStore recordings;
        final InspectionBrowserFlows flows;
        final InspectionRecordingRuntime runtime;
        final BrowserInspectionRuntimeGateway gateway = mock(BrowserInspectionRuntimeGateway.class);
        final Transport transport = new Transport();
        final TestClock clock = new TestClock();
        final MockMvc mvc;
        final InspectionEditorCheckpointStore checkpoints;
        final BrowserDomainHttpAccess access;

        Fixture(boolean unverified) throws Exception {
            JsonWebTokenUtil.setDefaultSecretKey("synthetic-domain-contract-key-only-not-production-12345678901234567890");
            var source = InspectionRecordingCheckpointTest.source();
            sql = new JdbcTemplate(source);
            sql.execute("create table domain_test_account(name varchar(40) primary key,roles varchar(100),credential_version bigint,disabled boolean)");
            for (String name : List.of("alice", "bob", "admin", "outside")) {
                sql.update("insert into domain_test_account values(?,?,1,false)", name, new Gson().toJson("outside".equals(name) ? List.of() : List.of("admin")));
            }
            com.usthe.sureness.provider.SurenessAccountProvider identities = name -> sql.query("select * from domain_test_account where name=?", (row, index) ->
                    new Account(row.getString("name"), List.of(new Gson().fromJson(row.getString("roles"), String[].class)),
                            row.getLong("credential_version"), row.getBoolean("disabled")), name).stream().findFirst().orElse(null);
            var accounts = new AccountServiceImpl(identities, mock(AuthTokenDao.class), new AccountCredentialVerifier(new IdentityPasswordPolicy()));
            var ui = new UiSessionService(accounts);
            flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
            checkpoints = InspectionRecordingCheckpointTest.store(source);
            recordings = new InspectionRecordingStore(checkpoints);
            runtime = new InspectionRecordingRuntime(recordings, flows);
            access = new BrowserDomainHttpAccess(ui);
            BrowserDomainTransport actual = unverified ? new BrowserDomainPolicyConfiguration().browserDomainTransport() : transport;
            var policy = new BrowserDomainPolicyService(new BrowserDomainPolicyStore(sql), access, actual, clock);
            var approvals = new BrowserDomainApprovals(runtime, access, policy, actual);
            mvc = MockMvcBuilders.standaloneSetup(new BrowserDomainPolicyController(approvals))
                    .addFilters(new UiSessionCookieAuthenticationFilter(new UiSessionCookieManager(), ui),
                            new SurenessSpring7ServletFilter(security()))
                    .addInterceptors(new ApiTokenValidationFilter(accounts)).build();
        }

        Document document(String actor, String workspace) {
            var doc = draft(new InspectionRecordingStore.Owner(actor, workspace), UUID.randomUUID().toString());
            var available = new AtomicBoolean(true);
            var process = mock(BrowserFlowProcess.class);
            when(process.available()).thenAnswer(ignored -> available.get());
            when(process.cleaned()).thenReturn(true);
            when(process.workspace(any())).thenAnswer(ignored -> new BrowserWorkspaceReply(null, List.of(), null, System.currentTimeMillis() + 300000));
            when(process.transferWorkspaceIfDesktopIdle(anyBoolean())).thenAnswer(
                    ignored -> new BrowserWorkspaceReply(null, List.of(), null, System.currentTimeMillis() + 300000));
            when(gateway.openFlow(any(), anyLong())).thenReturn(process);
            var task = JsonParser.parseString("{\"url\":\"https://target.example/\"}").getAsJsonObject();
            flows.execute(doc.run(), "root", "ref", "open", task, null, System.currentTimeMillis() + 600000, 1000, () -> false);
            runtime.command(doc.owner(), doc.id(), doc.client(), "root", new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "take", null));
            return new Document(doc.id(), doc.client(), doc.run(), doc.owner(), new Process(process, available));
        }

        Document draft(InspectionRecordingStore.Owner owner, String run) {
            String client = UUID.randomUUID().toString();
            var source = checkpoints.save(owner.principal(), new InspectionEditorCheckpointStore.Write(null, 0, null,
                    UUID.randomUUID().toString(), null, 0, "{\"name\":\"Domain fixture\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]}}",
                    UUID.randomUUID().toString()));
            var draft = recordings.create(owner, new InspectionRecordingStore.Create(source.id(), source.revision(), run, UUID.randomUUID().toString()));
            runtime.claim(owner, draft.id(), draft.revision(), client);
            return new Document(draft.id(), client, run, owner, null);
        }

        void event(Document doc, String origin) {
            transport.events.put(context(doc), List.of(new BrowserDomainTransport.NavigationIntent(origin, BrowserDomainPolicy.Navigation.POPUP)));
        }

        String context(Document doc) { return runtime.withDomainSession(doc.owner(), doc.id(), doc.client(), value -> value.session().contextId()); }

        MockHttpServletResponse get(Document doc) throws Exception { return perform(doc, MockMvcRequestBuilders.get(base(doc) + "/pending")); }

        MockHttpServletResponse decide(Document doc, String request, String decision) throws Exception {
            return perform(doc, MockMvcRequestBuilders.post(base(doc) + "/decisions/" + request).contentType("application/json")
                    .content("{\"decision\":\"" + decision + "\"}"));
        }

        MockHttpServletResponse perform(Document doc, MockHttpServletRequestBuilder request) throws Exception {
            return mvc.perform(request.header(CLIENT_HEADER, doc.client()).cookie(
                    new Cookie("hertzbeat_ui_access", token(doc.owner().principal(), doc.owner().workspace()))))
                    .andReturn().getResponse();
        }

        MockHttpServletResponse rule(String actor, String workspace, String method, int revision, String decision) throws Exception {
            var request = MockMvcRequestBuilders.request(org.springframework.http.HttpMethod.valueOf(method), RULES)
                    .header("Authorization", "Bearer " + token(actor, workspace)).contentType("application/json");
            String content = "{\"origin\":\"" + ORIGIN + "\",\"expectedRevision\":" + revision
                    + ("PUT".equals(method) ? ",\"decision\":\"" + decision + "\"" : "") + "}";
            return mvc.perform(request.content(content)).andReturn().getResponse();
        }

        String token(String actor, String workspace) {
            return JsonWebTokenUtil.issueJwt(actor, 3600L, "outside".equals(actor) ? List.of() : List.of("admin"),
                    new java.util.HashMap<>(Map.of(AuthTokenScopes.CLAIM_TOKEN_SCOPE, AuthTokenScopes.UI_SESSION,
                            AuthTokenScopes.CLAIM_WORKSPACE_ID, workspace, "credentialVersion", 1L)));
        }
    }

    static final class Transport implements BrowserDomainTransport {
        volatile BrowserDomainPolicy.Capability capability = BrowserDomainPolicy.Capability.VERIFIED;
        final Map<String, List<NavigationIntent>> events = new ConcurrentHashMap<>();
        volatile Runnable inspectAction = () -> { };
        volatile String applicationStatus = "APPLIED";
        volatile int applications;

        @Override public BrowserDomainPolicy.Capability capability(InspectionRecordingStore.Owner owner, BrowserDomainPolicy.Session session) { return capability; }

        @Override public BrowserDomainPolicy.Capability inspect(InspectionRecordingStore.Owner owner, BrowserDomainPolicy.Session session, String origin) {
            inspectAction.run();
            return capability;
        }

        @Override public Applied apply(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainChannel access,
                java.util.function.Supplier<BrowserDomainPolicy.Snapshot> supplier, String intentId) {
            var snapshot = supplier.get();
            applications++;
            if (intentId != null) events.computeIfPresent(access.session().contextId(), (key, values) -> values.stream()
                    .filter(value -> !intentId.equals(value.intentId())).toList());
            return new Applied(intentId == null ? "APPLIED" : applicationStatus, snapshot);
        }

        @Override public List<NavigationIntent> navigationIntents(org.apache.hertzbeat.manager.inspection.domain.BrowserDomainChannel access) {
            var value = events.get(access.session().contextId());
            return value == null ? List.of() : value;
        }
    }

    private record Account(String name, List<String> roles, long version, boolean disabled) implements VersionedAccount {
        @Override public String getAppId() { return name; }

        @Override public String getPassword() { return ""; }

        @Override public String getSalt() { return null; }

        @Override public List<String> getOwnRoles() { return roles; }

        @Override public boolean isDisabledAccount() { return disabled; }

        @Override public boolean isExcessiveAttempts() { return false; }

        @Override public long credentialVersion() { return version; }

        @Override public boolean bcryptPassword() { return true; }
    }

    static final class TestClock extends Clock {
        long offset;

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }

        @Override public Clock withZone(ZoneId zone) { return this; }

        @Override public Instant instant() { return Instant.ofEpochMilli(System.currentTimeMillis() + offset); }
    }

    private static SecurityManager security() throws Exception {
        Set<String> paths = new java.util.HashSet<>();
        for (String line : Files.readAllLines(root().resolve("hertzbeat-startup/src/main/resources/sureness.yml"))) {
            if (line.startsWith("  - /api/") && line.contains("===")) paths.add(line.substring(4).strip());
        }
        var matcher = new DefaultPathRoleMatcher();
        matcher.setPathTreeProvider(new PathTreeProvider() {
            @Override public Set<String> providePathData() { return paths; }

            @Override public Set<String> provideExcludedResource() { return Set.of(); }
        });
        matcher.buildTree();
        return new SecurityManager() {
            @Override public SubjectSum checkIn(Object request) {
                var subject = createSubject(request).getFirst();
                matcher.matchRole(subject);
                return new JwtProcessor().process(subject);
            }

            @Override public List<Subject> createSubject(Object request) {
                var subject = new JwtSubjectJakartaServletCreator().createSubject(request);
                if (subject == null) throw new com.usthe.sureness.processor.exception.IncorrectCredentialsException("TEST_TOKEN_MISSING");
                return List.of(subject);
            }
        };
    }

    static Path root() {
        Path root = Path.of("").toAbsolutePath();
        while (!Files.isDirectory(root.resolve("hertzbeat-startup"))) root = root.getParent();
        return root;
    }
}
