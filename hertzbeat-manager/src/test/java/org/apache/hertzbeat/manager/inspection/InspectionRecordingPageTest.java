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
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.when;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeRunner;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.controller.BrowserDomainPolicyController;
import org.apache.hertzbeat.manager.controller.BrowserDomainPolicyHttp;
import org.apache.hertzbeat.manager.controller.InspectionRecordingController;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainApprovals;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicyService;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainRuntimeTransport;
import org.apache.hertzbeat.manager.inspection.domain.BrowserFlowAuthorization;
import org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetPolicyStore;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.apache.hertzbeat.manager.ui.session.UiSessionService;
import org.apache.hertzbeat.manager.ui.session.UiSessionView;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionRecordingPageTest {
    private static final String BASE = "/api/inspection-workflows/recordings";
    private static final String SCOPE = "direct-recording";
    private static final Gson JSON = new Gson();
    private static final InspectionRecordingStore.Owner OWNER = new InspectionRecordingStore.Owner("alice", "workspace-a");
    @TempDir Path directory;
    private MockMvc mvc;
    private InspectionBrowserFlows flows;
    private InspectionRecordingStore store;
    private final UiSessionService sessions = mock(UiSessionService.class);
    private final String client = UUID.randomUUID().toString();

    @AfterEach
    void close() {
        try { if (flows != null) flows.shutdown(); }
        finally {
            SurenessContextHolder.clear();
            AuthTokenRequestContext.clear();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"namespace", "chromium-proxy"})
    void routesOnlyTheCurrentWriterToTheHeldPageWithoutCheckpointingPixelsOrInput(String mode) throws Exception {
        String id = startDirect("", mode);
        String path = BASE + "/" + id;
        var record = command("record");
        assertEquals(200, post(path + "/commands", record).getStatus());
        var before = store.get(OWNER, id);
        var view = command("view");
        var first = data(post(path + "/page", view));
        var frame = first.getAsJsonObject("frame");
        assertEquals(Set.of("id", "image", "width", "height", "sequence", "leaseId", "interactive"), frame.keySet());
        assertEquals(41, frame.get("sequence").getAsInt());
        assertEquals(0, first.get("inputSequence").getAsInt());
        var input = command("interact");
        input.addProperty("frameId", frame.get("id").getAsString());
        var event = JSON.toJsonTree(Map.of("type", "text", "leaseId", frame.get("leaseId").getAsString(), "sequence", 1, "text", "DummyFormText")).getAsJsonObject();
        input.add("interaction", event);
        var accepted = data(post(path + "/page", input));
        assertEquals(Set.of("selection"), accepted.keySet());
        var selection = accepted.getAsJsonObject("selection");
        assertEquals(Set.of("token", "label", "options"), selection.keySet());
        assertEquals(Set.of("label", "value", "disabled"), selection.getAsJsonArray("options").get(0).getAsJsonObject().keySet());
        assertFalse(accepted.toString().contains("DummyFormText"));
        var reconnect = data(post(path + "/page", command("view")));
        assertEquals(42, reconnect.getAsJsonObject("frame").get("sequence").getAsInt());
        assertEquals(1, reconnect.get("inputSequence").getAsInt());
        event.addProperty("leaseId", UUID.randomUUID().toString());
        assertEquals("WORKSPACE_STALE_FRAME", data(post(path + "/page", input)).get("error").getAsString());
        view.addProperty("scope", "another-scope");
        assertEquals(409, post(path + "/page", view).getStatus());
        view.addProperty("scope", SCOPE);
        view.addProperty("clientId", UUID.randomUUID().toString());
        assertEquals(409, post(path + "/page", view).getStatus());
        event.addProperty("text", "x".repeat(501));
        var malformed = post(path + "/page", input);
        assertEquals(400, malformed.getStatus());
        assertFalse(malformed.getContentAsString().contains("xxxxx"));
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-b");
        assertEquals(404, post(path + "/page", command("view")).getStatus());
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-a");
        var after = store.get(OWNER, id);
        assertEquals(before.revision(), after.revision());
        assertTrue(before.editorJson().equals(after.editorJson()));
        assertFalse(after.editorJson().contains("DummyFormText"));
        assertEquals(200, post(path + "/commands", command("frame")).getStatus());
        assertEquals(200, post(path + "/commands", command("stop")).getStatus());
        var reviewed = JsonParser.parseString(store.get(OWNER, id).editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals("review", reviewed.get("phase").getAsString());
        assertEquals("Next", reviewed.getAsJsonArray("steps").get(0).getAsJsonObject().get("target").getAsString());
        assertEquals(400, post(path + "/commands", command("view")).getStatus());
        assertEquals(200, post(path + "/commands", command("take")).getStatus());
        var nextHold = data(post(path + "/page", command("view")));
        assertEquals(0, nextHold.get("inputSequence").getAsInt());
        assertNotEquals(frame.get("leaseId"), nextHold.getAsJsonObject("frame").get("leaseId"));
        event.add("leaseId", frame.get("leaseId"));
        event.addProperty("text", "DummyFormText");
        assertEquals("WORKSPACE_STALE_FRAME", data(post(path + "/page", input)).get("error").getAsString());
        when(sessions.inspect("fixture")).thenReturn(UiSessionView.anonymous());
        assertEquals(403, post(path + "/page", command("view")).getStatus());
    }

    @ParameterizedTest
    @ValueSource(strings = {"recordingError", "error"})
    void deferredFramePreservesTheCheckpointAcrossApprovalAndFreshRead(String busyField) throws Exception {
        String id = startWithConfirmedStep(busyField);
        String path = BASE + "/" + id;
        var before = persisted(id);
        var held = data(post(path + "/page", command("view"))).getAsJsonObject("frame");
        data(post(path + "/page", enter(held, 1)));
        var frameRequest = command("frame");
        long requestedAt = System.currentTimeMillis();
        var deferred = data(post(path + "/commands", frameRequest));
        var after = persisted(id);
        assertEquals("recording", after.get("phase").getAsString());
        assertEquals(Set.of("reply", "draft"), deferred.keySet());
        var receipt = deferred.getAsJsonObject("reply");
        var expectedReply = JsonParser.parseString("""
                {"error":null,"steps":[],"frame":null,"leaseExpiresAt":null,"authentication":null}
                """).getAsJsonObject();
        expectedReply.addProperty(busyField, "WORKSPACE_BUSY");
        if ("recordingError".equals(busyField)) {
            var expiry = receipt.getAsJsonPrimitive("leaseExpiresAt");
            assertTrue(expiry.isNumber() && expiry.getAsLong() > requestedAt);
            expectedReply.add("leaseExpiresAt", expiry);
        }
        assertEquals(expectedReply, receipt);
        before.addProperty("lastCommandId", frameRequest.get("id").getAsString());
        assertEquals(before, after);
        assertEquals(store.get(OWNER, id).editorJson(), deferred.getAsJsonObject("draft").get("editorJson").getAsString());
        var withheld = JsonParser.parseString("{\"error\":\"WORKSPACE_FRAME_UNAVAILABLE\"}");
        assertEquals(withheld, data(post(path + "/page", command("view"))));
        assertEquals(withheld, data(post(path + "/page", enter(held, 2))));

        String approvals = "/api/browser-domain-approvals/recordings/" + id;
        var pending = data(mvc.perform(MockMvcRequestBuilders.get(approvals + "/pending").header("Authorization", "Bearer fixture")
                .header(BrowserDomainPolicyHttp.CLIENT_HEADER, client)).andReturn().getResponse());
        assertEquals("BROWSER_TARGET_AUTHORIZATION_REQUIRED", pending.get("code").getAsString());
        var request = pending.getAsJsonArray("pending").get(0).getAsJsonObject();
        assertEquals("REDIRECT", request.get("navigation").getAsString());
        var decision = data(mvc.perform(MockMvcRequestBuilders.post(approvals + "/decisions/" + request.get("requestId").getAsString())
                .header("Authorization", "Bearer fixture").header(BrowserDomainPolicyHttp.CLIENT_HEADER, client)
                .contentType("application/json").content(JSON.toJson(Map.of("choice", "SESSION_ALLOW",
                        "expectedPolicyRevision", pending.get("policyRevision").getAsString())))).andReturn().getResponse());
        assertEquals("ALLOW", decision.get("outcome").getAsString());
        var refresh = data(post(path + "/page", command("view")));
        assertEquals(held.get("leaseId"), refresh.getAsJsonObject("frame").get("leaseId"));
        assertNotEquals(held.get("id"), refresh.getAsJsonObject("frame").get("id"));
        assertEquals(1, refresh.get("inputSequence").getAsInt());
        assertEquals(deferred, data(post(path + "/commands", frameRequest)));
        var fresh = data(post(path + "/commands", command("frame"))).getAsJsonObject("reply");
        assertTrue(fresh.get("frame").isJsonObject());
        var expected = before.getAsJsonArray("captureSteps").deepCopy();
        var entered = expected.get(0).getAsJsonObject().deepCopy();
        entered.addProperty("type", "key");
        entered.addProperty("key", "Enter");
        expected.add(entered);
        assertEquals(expected, fresh.get("steps"));
        assertEquals(fresh.get("steps"), persisted(id).get("captureSteps"));
        data(post(path + "/commands", command("stop")));
        assertEquals("review", persisted(id).get("phase").getAsString());
        assertEquals(fresh.get("steps"), persisted(id).get("steps"));
    }

    @Test
    void newDocumentContinuesCaptureWithFreshInputLease() throws Exception {
        String id = startWithConfirmedStep("reattach");
        String path = BASE + "/" + id;
        var oldFrame = data(post(path + "/page", command("view"))).getAsJsonObject("frame");
        data(post(path + "/page", enter(oldFrame, 1)));
        String next = UUID.randomUUID().toString();
        int revision = store.get(OWNER, id).revision();
        assertEquals(409, post(path + "/claim", Map.of("clientId", next, "expectedRevision", revision - 1)).getStatus());
        data(post(path + "/claim", Map.of("clientId", next, "expectedRevision", revision)));
        assertEquals("recording", persisted(id).get("phase").getAsString());
        assertEquals(2, persisted(id).getAsJsonArray("captureSteps").size());
        assertEquals(409, post(path + "/page", enter(oldFrame, 1)).getStatus());
        var view = command("view");
        view.addProperty("clientId", next);
        var newFrame = data(post(path + "/page", view)).getAsJsonObject("frame");
        assertNotEquals(oldFrame.get("leaseId"), newFrame.get("leaseId"));
        var stale = enter(oldFrame, 1);
        stale.addProperty("clientId", next);
        assertEquals("WORKSPACE_STALE_FRAME", data(post(path + "/page", stale)).get("error").getAsString());
        var more = enter(newFrame, 1);
        more.addProperty("clientId", next);
        data(post(path + "/page", more));
        var stop = command("stop");
        stop.addProperty("clientId", next);
        data(post(path + "/commands", stop));
        var saved = persisted(id).getAsJsonArray("steps");
        assertEquals(3, saved.size());
        assertEquals("tap", saved.get(0).getAsJsonObject().get("type").getAsString());
        assertEquals("Enter", saved.get(1).getAsJsonObject().get("key").getAsString());
        assertEquals("Enter", saved.get(2).getAsJsonObject().get("key").getAsString());
    }

    @Test
    void losingTheCaptureHandoffReceiptPreservesThePrefixAndClosesControl() throws Exception {
        String id = startWithConfirmedStep("drop-reattach");
        String path = BASE + "/" + id;
        var held = data(post(path + "/page", command("view"))).getAsJsonObject("frame");
        data(post(path + "/page", enter(held, 1)));
        var prefix = persisted(id).getAsJsonArray("captureSteps");
        assertEquals(1, prefix.size());
        String next = UUID.randomUUID().toString();
        var denied = post(path + "/claim", Map.of("clientId", next,
                "expectedRevision", store.get(OWNER, id).revision()));
        assertEquals(409, denied.getStatus());
        assertEquals("WORKSPACE_ACTION_UNCONFIRMED", JsonParser.parseString(denied.getContentAsString()).getAsJsonObject().get("msg").getAsString());
        data(mvc.perform(MockMvcRequestBuilders.get(path).header("Authorization", "Bearer fixture")).andReturn().getResponse());
        var recording = persisted(id);
        assertEquals("interrupted", recording.get("phase").getAsString());
        var confirmed = recording.getAsJsonArray("captureSteps");
        assertEquals(2, confirmed.size());
        assertEquals(prefix.get(0), confirmed.get(0));
        assertEquals("Enter", confirmed.get(1).getAsJsonObject().get("key").getAsString());
        assertTrue(recording.getAsJsonArray("steps").isEmpty());
        assertFalse(recording.toString().contains(held.get("image").getAsString()));
        assertFalse(recording.toString().contains(held.get("leaseId").getAsString()));
        assertEquals(client, store.internal(OWNER, id).editorSessionId());
        assertEquals(410, post(path + "/page", command("view")).getStatus());
    }

    @Test
    void refusedPrefixCheckpointLeavesTheCurrentInputGenerationUsable() throws Exception {
        String id = startWithConfirmedStep("reattach");
        String path = BASE + "/" + id;
        var held = data(post(path + "/page", command("view"))).getAsJsonObject("frame");
        data(post(path + "/page", enter(held, 1)));
        var before = store.get(OWNER, id);
        var claim = Map.of("clientId", UUID.randomUUID().toString(), "expectedRevision", before.revision());
        doThrow(InspectionWorkflowStore.error("RECORDING_DRAFT_CONFLICT")).doCallRealMethod().when(store)
                .update(eq(OWNER), eq(id), eq(client), eq(before.revision()), any());
        var refused = post(path + "/claim", claim);
        assertEquals(409, refused.getStatus());
        assertEquals("RECORDING_DRAFT_CONFLICT", JsonParser.parseString(refused.getContentAsString()).getAsJsonObject().get("msg").getAsString());
        assertEquals(before, store.get(OWNER, id));
        var current = data(post(path + "/page", command("view")));
        assertEquals(held.get("leaseId"), current.getAsJsonObject("frame").get("leaseId"));
        assertEquals(1, current.get("inputSequence").getAsInt());
        data(post(path + "/page", enter(current.getAsJsonObject("frame"), 2)));
        data(post(path + "/claim", claim));
        assertEquals(3, persisted(id).getAsJsonArray("captureSteps").size());
    }

    @Test
    void olderPageWorkersTransferOnlyTheConfirmedRecordingPrefix() throws Exception {
        String id = startWithConfirmedStep("legacy");
        var prefix = persisted(id).get("captureSteps");
        data(post(BASE + "/" + id + "/claim", Map.of("clientId", UUID.randomUUID().toString(),
                "expectedRevision", store.get(OWNER, id).revision())));
        var recording = persisted(id);
        assertEquals("interrupted", recording.get("phase").getAsString());
        assertEquals(prefix, recording.get("captureSteps"));
        assertTrue(recording.getAsJsonArray("steps").isEmpty());
    }

    @Test
    void signInInProgressKeepsItsConfirmedStepsAndRedactedAuthenticationMetadata() throws Exception {
        String id = startWithConfirmedStep("auth-reattach");
        var prefix = persisted(id).get("captureSteps");
        data(post(BASE + "/" + id + "/claim", Map.of("clientId", UUID.randomUUID().toString(),
                "expectedRevision", store.get(OWNER, id).revision())));
        var recording = persisted(id);
        assertEquals("interrupted", recording.get("phase").getAsString());
        assertEquals(prefix, recording.get("captureSteps"));
        assertEquals(JsonParser.parseString("""
                {"state":"pending","afterStep":1,"actions":["privateInput"]}
                """), recording.get("authentication"));
    }

    @Test
    void busyCaptureKeepsThePreviousWriterUntilThePageSettles() throws Exception {
        String id = startWithConfirmedStep("busy-reattach");
        String path = BASE + "/" + id;
        var before = store.get(OWNER, id);
        var next = UUID.randomUUID().toString();
        var claim = Map.of("clientId", next, "expectedRevision", before.revision());
        var oldFrame = data(post(path + "/page", command("view"))).getAsJsonObject("frame");
        var busy = post(path + "/claim", claim);
        assertEquals(409, busy.getStatus());
        assertEquals("WORKSPACE_BUSY", JsonParser.parseString(busy.getContentAsString()).getAsJsonObject().get("msg").getAsString());
        assertEquals(before, store.get(OWNER, id));
        data(post(path + "/page", enter(oldFrame, 1)));
        data(post(path + "/claim", claim));
        var stop = command("stop");
        stop.addProperty("clientId", next);
        data(post(path + "/commands", stop));
        assertEquals(2, persisted(id).getAsJsonArray("steps").size());
    }

    @ParameterizedTest
    @ValueSource(strings = {"page", "commands", "claim", "reap"})
    void repeatedBusyClaimsCannotKeepAnAbandonedWriterAlive(String requestAfterExpiry) throws Exception {
        String id = startDirect("abandoned-reattach");
        String path = BASE + "/" + id;
        data(post(path + "/commands", command("record")));
        var frame = command("frame");
        var lastActivity = data(post(path + "/commands", frame)).getAsJsonObject("reply");
        long expiresAt = lastActivity.get("leaseExpiresAt").getAsLong();
        var before = store.get(OWNER, id);
        String next = UUID.randomUUID().toString();
        var claim = Map.of("clientId", next, "expectedRevision", before.revision());
        for (int attempt = 0; attempt < 2; attempt++) {
            var busy = post(path + "/claim", claim);
            assertEquals(409, busy.getStatus());
            assertEquals("WORKSPACE_BUSY", JsonParser.parseString(busy.getContentAsString()).getAsJsonObject().get("msg").getAsString());
        }
        assertEquals(before, store.get(OWNER, id));
        Thread.sleep(Math.max(0, expiresAt - System.currentTimeMillis()));
        if ("page".equals(requestAfterExpiry)) {
            assertEquals(410, post(path + "/page", command("view")).getStatus());
        } else if ("commands".equals(requestAfterExpiry)) {
            assertEquals(410, post(path + "/commands", frame).getStatus());
            assertEquals(410, post(path + "/commands", command("frame")).getStatus());
        } else if ("reap".equals(requestAfterExpiry)) {
            flows.reapUnavailable();
            assertFalse(flows.namespace(persisted(id).get("runId").getAsString(), SCOPE));
        }
        data(post(path + "/claim", Map.of("clientId", next, "expectedRevision", store.get(OWNER, id).revision())));
        var recovered = persisted(id);
        assertEquals("interrupted", recovered.get("phase").getAsString());
        assertEquals(lastActivity.get("steps"), recovered.get("captureSteps"));
        assertTrue(recovered.getAsJsonArray("steps").isEmpty());
        assertEquals(next, store.internal(OWNER, id).editorSessionId());
        var view = command("view");
        view.addProperty("clientId", next);
        assertEquals(410, post(path + "/page", view).getStatus());
    }

    @ParameterizedTest
    @CsvSource({"frame,WORKSPACE_FRAME_UNAVAILABLE", "stop,WORKSPACE_ACTION_UNCONFIRMED"})
    void unconfirmedResultsInterruptAndRetainTheCapturedPrefix(String action, String error) throws Exception {
        String id = startWithConfirmedStep(error);
        var before = persisted(id);
        var result = data(post(BASE + "/" + id + "/commands", command(action)));
        assertEquals(error, result.getAsJsonObject("reply").get("error").getAsString());
        var interrupted = persisted(id);
        assertEquals("interrupted", interrupted.get("phase").getAsString());
        assertEquals(error, interrupted.get("errorCode").getAsString());
        assertEquals(before.get("steps"), interrupted.get("steps"));
        assertEquals(before.get("captureSteps"), interrupted.get("captureSteps"));
    }

    @Test
    void lostStopAcknowledgementClosesControlAndReconcilesTheConfirmedPrefixOnRead() throws Exception {
        String id = startWithConfirmedStep("drop-stop");
        String path = BASE + "/" + id;
        var prefix = persisted(id).get("captureSteps");
        var lost = post(path + "/commands", command("stop"));
        assertEquals(409, lost.getStatus());
        assertEquals("WORKSPACE_ACTION_UNCONFIRMED", JsonParser.parseString(lost.getContentAsString()).getAsJsonObject().get("msg").getAsString());
        data(mvc.perform(MockMvcRequestBuilders.get(path).header("Authorization", "Bearer fixture")).andReturn().getResponse());
        var recovered = persisted(id);
        assertEquals("interrupted", recovered.get("phase").getAsString());
        assertEquals("WORKSPACE_CLOSED", recovered.get("errorCode").getAsString());
        assertEquals(prefix, recovered.get("captureSteps"));
        assertEquals(410, post(path + "/page", command("view")).getStatus());
    }

    @Test
    void portableDirectRequiresTheConfiguredProviderBeforeGrantingControl() throws Exception {
        String id = startDirect("foreign-provider", "chromium-proxy");
        assertEquals("interrupted", persisted(id).getAsJsonObject("direct").get("state").getAsString());
        var refused = post(BASE + "/" + id + "/page", command("view"));
        assertEquals(409, refused.getStatus());
        assertEquals("RECORDING_SCOPE_CONFLICT", JsonParser.parseString(refused.getContentAsString()).getAsJsonObject().get("msg").getAsString());
    }

    @Test
    void recordedTryDraftUsesItsJournaledOwnerAndReplaysTheReviewedStepsHeadlessly() throws Exception {
        String id = startDirect("", "chromium-proxy");
        var record = command("record");
        record.addProperty("originAware", true);
        data(post(BASE + "/" + id + "/commands", record));
        data(post(BASE + "/" + id + "/commands", command("stop")));
        var captured = persisted(id);
        assertEquals("review", captured.get("phase").getAsString());
        var steps = captured.getAsJsonArray("steps");
        assertEquals("tap", steps.get(0).getAsJsonObject().get("type").getAsString());

        String url = captured.getAsJsonObject("direct").get("targetUrl").getAsString();
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        var phases = new java.util.HashMap<String, JsonObject>();
        for (var item : definition.getAsJsonObject("graph").getAsJsonArray("nodes")) {
            var action = item.getAsJsonObject().getAsJsonObject("data");
            if (!action.has("action")) continue;
            action.remove("modelProfile");
            action.remove("capability");
            var parameters = action.getAsJsonObject("parameters");
            parameters.addProperty("url", url);
            phases.put(action.get("action").getAsString(), parameters);
        }
        phases.get("browserReady").addProperty("readyText", "Ready");
        phases.get("browserOpen").addProperty("replayProfile", "authorized-site-v1");
        phases.get("browserCheck").addProperty("replayProfile", "authorized-site-v1");
        phases.get("browserCheck").add("steps", steps);

        var source = InspectionWorkflowStoreTest.source();
        var sql = new JdbcTemplate(source);
        var workflows = new InspectionWorkflowStore(sql, new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
        var authorization = new BrowserRunAuthorization(sql, new BrowserFlowAuthorization(mock(BrowserTargetPolicyStore.class), workflows, store));
        var inputs = new JsonObject();
        var manifest = authorization.explicit(OWNER, null, 0, definition, inputs, null);
        var run = workflows.admitDraft(UUID.randomUUID().toString(), null, "Recorded trial", 0, definition, inputs, 30000).run();
        authorization.bind(run.id(), run.workflowId(), manifest);
        var admission = authorization.admission(run.id(), run.workflowId(), run.workflowRef(), "phase0", url);
        assertEquals("EXPLICIT_USER_START", admission.source());
        assertEquals("INTERACTIVE", admission.executionMode());

        long deadline = run.createdAt() + run.timeoutMs();
        for (String action : List.of("browserOpen", "browserReady", "browserCheck")) {
            String phase = action.substring("browser".length()).toLowerCase(java.util.Locale.ROOT);
            var result = flows.executeManaged(run.id(), "root", run.workflowRef(), phase, phases.get(action), null, deadline, 5000,
                    () -> false, "open".equals(phase) ? admission : null);
            assertTrue(result.passed(), result.failureKind());
        }
        var denied = assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.runDomain(run.id(), "root", OWNER));
        assertEquals("WORKSPACE_TRANSPORT_MISMATCH", denied.getMessage());
        assertTrue(flows.closeScope(run.id(), "root"));
    }

    private String startWithConfirmedStep(String frameOutcome) throws Exception {
        String id = startDirect(frameOutcome);
        var path = BASE + "/" + id + "/commands";
        var record = command("record");
        record.addProperty("originAware", true);
        data(post(path, record));
        data(post(path, command("frame")));
        var recording = persisted(id);
        assertEquals("recording", recording.get("phase").getAsString());
        assertEquals("Next", recording.getAsJsonArray("captureSteps").get(0).getAsJsonObject().get("target").getAsString());
        return id;
    }

    private JsonObject persisted(String id) {
        return InspectionRecordingStore.content(store.internal(OWNER, id)).getAsJsonObject("recording");
    }

    private JsonObject command(String action) {
        return JSON.toJsonTree(Map.of("clientId", client, "scope", SCOPE, "id", UUID.randomUUID().toString(), "action", action)).getAsJsonObject();
    }

    private JsonObject enter(JsonObject frame, int sequence) {
        var input = command("interact");
        input.add("frameId", frame.get("id"));
        input.add("interaction", JSON.toJsonTree(Map.of("type", "key", "key", "Enter",
                "leaseId", frame.get("leaseId").getAsString(), "sequence", sequence)));
        return input;
    }

    private MockHttpServletResponse post(String path, Object body) throws Exception {
        return mvc.perform(MockMvcRequestBuilders.post(path).header("Authorization", "Bearer fixture")
                .contentType("application/json").content(JSON.toJson(body))).andReturn().getResponse();
    }

    private static JsonObject data(MockHttpServletResponse response) throws Exception {
        assertEquals(200, response.getStatus());
        assertEquals("no-store", response.getHeader("Cache-Control"));
        return JsonParser.parseString(response.getContentAsString()).getAsJsonObject().getAsJsonObject("data");
    }

    private String startDirect(String frameOutcome) throws Exception {
        return startDirect(frameOutcome, "namespace");
    }

    private String startDirect(String frameOutcome, String mode) throws Exception {
        var subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("alice");
        when(subject.getRoles()).thenReturn(List.of("admin"));
        SurenessContextHolder.bindSubject(subject);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-a");
        when(sessions.inspect("fixture")).thenReturn(new UiSessionView(true, "alice", List.of("admin"), "workspace-a", Instant.now().plusSeconds(120)));
        var rules = mock(BrowserTargetPolicyStore.class);
        when(rules.read(any())).thenReturn(new BrowserTargetPolicyStore.Stored(0, List.of(), 0, List.of()));
        var policy = mock(BrowserDomainPolicyService.class);
        var access = new BrowserDomainHttpAccess(sessions);
        var transport = new BrowserDomainRuntimeTransport();
        var targets = new BrowserTargetScopeService(rules, Clock.systemUTC());
        var owned = new BrowserDomainOwnedScopes(policy, access, transport);
        owned.setTargets(targets);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setAdapter("deterministic-test");
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setRecordingEgressMode(mode);
        properties.setSmokescreenBinary(directory.resolve("fixture-proxy").toString());
        properties.setEgressConfig(directory.resolve("fixture-policy.json").toString());
        Files.writeString(directory.resolve("flow-worker.mjs"), WORKER.formatted(JSON.toJson(frameOutcome), JSON.toJson(mode)));
        var runner = new BrowserRuntimeRunner(properties);
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        when(gateway.openRecording(any(), anyLong(), any())).thenAnswer(call -> runner.openRecording(
                call.getArgument(0), call.getArgument(1), call.getArgument(2)));
        when(gateway.openFlow(any(), anyLong(), any())).thenAnswer(call -> runner.openFlow(
                call.getArgument(0), call.getArgument(1), call.getArgument(2)));
        flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.setOwnedDomains(owned);
        var checkpoints = InspectionRecordingCheckpointTest.store(InspectionRecordingCheckpointTest.source());
        store = spy(new InspectionRecordingStore(checkpoints));
        var runtime = new InspectionRecordingRuntime(store, flows);
        var direct = new InspectionDirectRecording(checkpoints, store, runtime, flows, gateway, properties);
        var approvals = new BrowserDomainApprovals(runtime, access, policy, transport);
        approvals.setTargets(targets);
        mvc = MockMvcBuilders.standaloneSetup(new InspectionRecordingController(store, runtime, direct), new BrowserDomainPolicyController(approvals)).build();
        String url = "http://127.0.0.1/form";
        String editor = JSON.toJson(Map.of("name", "Fixture", "nodeId", "", "canvas", Map.of("edges", List.of(), "nodes",
                List.of(Map.of("id", "open", "type", "openPage", "data", Map.of("targetUrl", url))))));
        return data(post(BASE + "/direct", new InspectionDirectRecording.Start(client, url, MAIN_COLLECTOR_NODE, editor))).get("id").getAsString();
    }

    // Deterministic private-pipe peer. All identifiers and pixels are synthetic and no browser or target is contacted.
    private static final String WORKER = """
            import { createInterface } from 'node:readline';
            import { randomUUID } from 'node:crypto';
            const send = value => console.log(JSON.stringify(value));
            const generation = randomUUID();
            const outcome = %s, origin = 'http://login.example.test:80';
            const mode = %s;
            const provider = mode === 'chromium-proxy' && outcome !== 'foreign-provider' ? 'chromium-managed-proxy' : 'linux-managed-chromium';
            const capability = {status:'VERIFIED',mode:'managed-target-v1',provider,generation,networkPolicyFingerprint:'a'.repeat(64)};
            const addressSetFingerprint = 'b309a0134773b80571c2f1bc7e563fdcbd3786fa27e00f66ee7aff1ccd6a8a9e';
            const next = {target:'Next',locator:{kind:'id',name:'Next'},sourceOrigin:'http://127.0.0.1'};
            const steps = [{type:'tap',...next}];
            let recording = false, checkpoints = 0, approved = false, intent;
            let startOrigin, startDocumentAllowed = false;
            let leaseId, surface, frames = 40, cursor = 0;
            for await (const line of createInterface({input: process.stdin})) {
              const c = JSON.parse(line);
              if (c.type === 'execute') {
                const b = c.domainBootstrap, q = c.request;
                if (b) {
                  startOrigin = b.rootAdmission.origin;
                  if (process.env.HERTZBEAT_BROWSER_EGRESS_MODE !== mode || process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT !== 'screenshot'
                      || b.executionMode !== 'INTERACTIVE' || b.targetPolicy.binding.browserSessionId !== b.binding.contextId) throw Error('bootstrap');
                  if (b.targetPolicy.binding.targetId === 'phase0' && (q.task.manualOnly || b.rootAdmission.source !== 'EXPLICIT_USER_START')) throw Error('replay');
                  send({kind:'domainBootstrap',id:c.id,binding:b.binding,seq:b.seq,nonce:b.nonce,epoch:b.epoch,status:'APPLIED',capability,
                    rootAdmission:{origin:b.rootAdmission.origin,addresses:['127.0.0.1'],port:80,generation:randomUUID(),private:true,revision:'1',
                      addressSetFingerprint}});
                }
                if (q.task.phase === 'check' && (q.task.replayProfile !== 'authorized-site-v1' || q.task.steps.length !== 1
                    || q.task.steps[0].type !== 'tap' || q.task.steps[0].locator.name !== 'Next')) throw Error('recorded step');
                send({kind:'result',id:c.id,result:{protocolVersion:2,runId:q.runId,taskId:'1',configRevision:q.configRevision,
                  status:'PASSED',executionMode:'DETERMINISTIC_TEST',modelRequestsUsed:0,stage:'COMPLETE',steps:[],cleanupStatus:'RETAINED'}});
              } else if (c.type === 'domainPending') {
                send({kind:c.type,id:c.id,binding:c.binding,capability,intents:intent && !approved ? [intent] : [],observations:[]});
              } else if (c.type === 'domainApply' || c.type === 'domainReset') {
                startDocumentAllowed = c.type === 'domainApply' && c.allowlist.includes(startOrigin)
                  && c.documentGrants.some(g => g.origin === startOrigin && g.private === true && g.addresses.join(',') === '127.0.0.1');
                if (intent && c.intentId === intent.intentId && c.intentDecision === 'ALLOW' && c.allowlist.includes(origin)) {
                  approved = true;
                }
                send({kind:c.type,id:c.id,binding:c.binding,seq:c.seq,nonce:c.nonce,epoch:c.epoch,status:'APPLIED',capability});
              } else if (c.type === 'workspace') {
                const reply = {kind:'workspace',id:c.id,leaseExpiresAt:Math.min(Date.now()+20000,c.deadline)};
                if (c.action === 'take') { leaseId = randomUUID(); cursor = 0; }
                else if (!leaseId) throw Error('human lease');
                if (c.action === 'record') {
                  recording = true;
                  if (outcome.endsWith('reattach')) reply.recordingReattachSupported = true;
                }
                if (c.action === 'reattachRecording') {
                  if (outcome === 'drop-reattach') break;
                  if (!recording || !outcome.endsWith('reattach')) throw Error('inactive capture');
                  if (!startDocumentAllowed) { send({kind:'workspace',id:c.id,error:'WORKSPACE_FRAME_UNAVAILABLE'}); continue; }
                  leaseId = randomUUID(); cursor = 0; surface = undefined;
                  reply.recordingContinues = true;
                }
                if (recording && outcome === 'busy-reattach' && c.action === 'frame' && ++checkpoints === 2) {
                  send({...reply,recordingError:'WORKSPACE_BUSY',steps:[]}); continue;
                }
                if (recording && outcome === 'abandoned-reattach' && c.action === 'frame') {
                  if (++checkpoints === 1) reply.leaseExpiresAt = Math.min(Date.now()+1200,c.deadline);
                  else { send({...reply,recordingError:'WORKSPACE_BUSY',steps:[]}); continue; }
                }
                if (recording && outcome && !outcome.endsWith('reattach') && c.action === 'frame' && ++checkpoints > 1 && !approved) {
                  intent ??= {intentId:randomUUID(),origin,kind:'DOCUMENT',navigation:'REDIRECT',resourceType:'document',addresses:['127.0.0.1'],
                    port:80,addressSetFingerprint,generation,observedAt:Date.now(),expiresAt:Math.min(c.deadline,Date.now()+30000),private:true,eligibility:'APPROVABLE'};
                  // Only a recorder result carries the worker's bounded idle renewal.
                  if (outcome === 'recordingError') send({...reply,recordingError:'WORKSPACE_BUSY',steps:[]});
                  else send({kind:'workspace',id:c.id,error:outcome === 'error' ? 'WORKSPACE_BUSY' : outcome});
                  continue;
                }
                if (intent && !approved && ['view','interact'].includes(c.action)) {
                  send({kind:'workspace',id:c.id,error:'WORKSPACE_FRAME_UNAVAILABLE'}); continue;
                }
                if (c.action === 'view' || c.action === 'frame') surface = randomUUID();
                const frame = {id:surface,image:'aW1n',width:200,height:100,buttons:[],inputs:[]};
                if (c.action === 'view') Object.assign(reply,{frame:{...frame,sequence:++frames,interactive:true,leaseId,privateField:true},
                  inputSequence:cursor,steps:[],privateField:true});
                if (c.action === 'interact') {
                  const i = c.interaction;
                  if (i.leaseId !== leaseId || c.frameId !== surface || i.sequence !== cursor+1) throw Error('interaction');
                  cursor++;
                  if (i.type === 'key' && i.key === 'Enter' && recording) steps.push({type:'key',key:'Enter',...next});
                  else {
                    if (i.type !== 'text' || i.text !== 'DummyFormText' || Object.keys(i).sort().join(',') !== 'leaseId,sequence,text,type') throw Error('interaction');
                    reply.selection = {token:randomUUID(),label:'Region',privateField:true,options:[{label:'West',value:'w',disabled:false,privateField:true}]};
                  }
                }
                if (c.action === 'frame') Object.assign(reply,{frame,steps:outcome ? steps : []});
                if (outcome === 'auth-reattach' && ['frame','stop'].includes(c.action))
                  reply.recordingAuthentication = {state:'pending',afterStep:1,actions:['privateInput']};
                if (c.action === 'stop') {
                  recording = false;
                  if (outcome === 'drop-stop') break;
                  if (outcome === 'WORKSPACE_ACTION_UNCONFIRMED') { send({kind:'workspace',id:c.id,error:outcome}); continue; }
                  reply.steps = steps;
                }
                send(reply);
              }
            }
            """;
}
