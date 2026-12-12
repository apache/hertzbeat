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

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import com.google.gson.JsonObject;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainBootstrap;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.apache.hertzbeat.manager.inspection.domain.BrowserTargetScopeService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;

class InspectionRecordingRuntimeTest {
    private static final String RUN = "11111111-1111-4111-8111-111111111111";
    private static final InspectionRecordingStore.Owner OWNER = new InspectionRecordingStore.Owner("alice", "workspace-a");
    private static final String EDITOR = "{\"name\":\"Fixture\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]}}";

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void recordingScopesRequireMatchingPrincipalAndWorkspace(boolean direct) {
        var checkpoints = InspectionRecordingCheckpointTest.store(InspectionRecordingCheckpointTest.source());
        var store = new InspectionRecordingStore(checkpoints);
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        var domains = mock(BrowserDomainOwnedScopes.class);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.setOwnedDomains(domains);
        var runtime = new InspectionRecordingRuntime(store, flows);
        var otherUser = new InspectionRecordingStore.Owner("bob", OWNER.workspace());
        var otherWorkspace = new InspectionRecordingStore.Owner(OWNER.principal(), "workspace-b");
        var userDraft = linkedDraft(checkpoints, store, otherUser);
        var workspaceDraft = linkedDraft(checkpoints, store, otherWorkspace);
        String url = "http://example.test/";
        String scope = direct ? "direct-recording" : "root";
        var draft = direct ? store.createDirect(OWNER, new InspectionRecordingStore.Create(UUID.randomUUID().toString(), 1, RUN,
                UUID.randomUUID().toString()), EDITOR, url, "collector") : linkedDraft(checkpoints, store, OWNER);
        long deadline = System.currentTimeMillis() + 60_000;
        String context = UUID.randomUUID().toString();
        var session = new BrowserDomainPolicy.Session(RUN, scope, context, "collector", deadline);
        var bootstrap = new BrowserDomainBootstrap(new BrowserDomainReply.Binding(context, context, deadline), 1, context,
                List.of("http://example.test:80"), new BrowserDomainReply.Epoch(context, "0", "0"));
        var prepared = new BrowserDomainOwnedScopes.Prepared(OWNER, session, "http://example.test:80", null, bootstrap);
        var opened = mock(BrowserVisualResult.class);
        when(opened.passed()).thenReturn(true);
        when(process.available()).thenReturn(true);
        when(process.execute(any(), isNull(), isNull(), isNull(), anyLong(), any())).thenReturn(opened);
        var task = new JsonObject();
        task.addProperty("url", url);
        if (direct) {
            String reference = "recording:" + draft.id();
            when(domains.prepare(OWNER, RUN, scope, url, deadline, reference)).thenReturn(prepared);
            when(gateway.openRecording(url, deadline, bootstrap)).thenReturn(process);
            flows.executeOwned(OWNER, RUN, scope, reference, task, deadline, deadline, () -> false);
        } else {
            var admission = new BrowserTargetScopeService.Admission(OWNER, "flow", "target", "collector", "EXPLICIT_USER_START", "INTERACTIVE", false, null);
            when(domains.prepare(admission, RUN, scope, url, deadline)).thenReturn(prepared);
            when(gateway.openFlow(url, deadline, bootstrap)).thenReturn(process);
            flows.executeManaged(RUN, scope, "flow@1", "open", task, null, deadline, 1000, () -> false, admission);
        }
        try {
            assertAll(
                    () -> assertEquals(List.of(scope), runtime.scopes(OWNER, draft.id()), "Lease owner"),
                    () -> assertEquals(List.of(), runtime.scopes(otherUser, userDraft.id()), "Different principal"),
                    () -> assertEquals(List.of(), runtime.scopes(otherWorkspace, workspaceDraft.id()), "Different workspace"));
            when(process.headlessReplay()).thenReturn(true);
            assertEquals(List.of(), runtime.scopes(OWNER, draft.id()));
            verify(process, never()).workspace(any());
        } finally {
            flows.close(RUN);
        }
    }

    @Test
    void originAwareStartSerializesConcurrentEditorWrites() throws Exception {
        var fixture = fixture();
        String client = UUID.randomUUID().toString();
        fixture.runtime.claim(OWNER, fixture.draft.id(), 1, client);
        var current = fixture.store.get(OWNER, fixture.draft.id());
        var entered = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        when(fixture.flows.workspace(any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            entered.countDown();
            if (!release.await(5, java.util.concurrent.TimeUnit.SECONDS)) throw new IllegalStateException("Test worker timed out");
            return new BrowserWorkspaceReply(null, List.of());
        });
        try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var start = executor.submit(() -> fixture.runtime.command(OWNER, current.id(), client, "root",
                    new BrowserWorkspaceCommand("record", "record", null, null, null, true, null, null)));
            try {
                org.junit.jupiter.api.Assertions.assertTrue(entered.await(5, java.util.concurrent.TimeUnit.SECONDS));
                var editEntered = new java.util.concurrent.CountDownLatch(1);
                var edit = executor.submit(() -> {
                    editEntered.countDown();
                    return fixture.runtime.edit(OWNER, current.id(), new InspectionRecordingStore.Edit(current.revision(), client,
                            "[{\"type\":\"tap\",\"target\":\"Next\"}]", "", "root"));
                });
                org.junit.jupiter.api.Assertions.assertTrue(editEntered.await(5, java.util.concurrent.TimeUnit.SECONDS));
                assertThrows(java.util.concurrent.TimeoutException.class, () -> edit.get(100, java.util.concurrent.TimeUnit.MILLISECONDS));
                release.countDown();
                start.get(5, java.util.concurrent.TimeUnit.SECONDS);
                var failure = assertThrows(java.util.concurrent.ExecutionException.class, () -> edit.get(5, java.util.concurrent.TimeUnit.SECONDS));
                org.junit.jupiter.api.Assertions.assertInstanceOf(InspectionWorkflowStore.WorkflowException.class, failure.getCause());
                var recording = recording(fixture.store.get(OWNER, current.id()));
                assertEquals(true, recording.get("originAware").getAsBoolean());
                assertEquals(0, recording.getAsJsonArray("steps").size());
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    void originAwareRestartCannotInvalidateExistingLegacyDraft() {
        var fixture = fixture();
        String client = UUID.randomUUID().toString();
        fixture.runtime.claim(OWNER, fixture.draft.id(), 1, client);
        var current = fixture.store.get(OWNER, fixture.draft.id());
        var edited = fixture.store.edit(OWNER, current.id(), new InspectionRecordingStore.Edit(current.revision(), client,
                "[{\"type\":\"tap\",\"target\":\"Next\"}]", "", "root"));
        assertEquals("RECORDING_LEGACY_DRAFT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.runtime.command(OWNER, current.id(), client, "root",
                        new BrowserWorkspaceCommand("record", "record", null, null, null, true, null, null))).getMessage());
        assertEquals(edited, fixture.store.get(OWNER, current.id()));
        verify(fixture.flows, never()).workspace(any(), any(), any(), any(), any());
        var empty = fixture.store.edit(OWNER, current.id(), new InspectionRecordingStore.Edit(edited.revision(), client, "[]", "", "root"));
        fixture.runtime.command(OWNER, empty.id(), client, "root",
                new BrowserWorkspaceCommand("record", "record", null, null, null, true, null, null));
        assertEquals(true, recording(fixture.store.get(OWNER, current.id())).get("originAware").getAsBoolean());
    }

    @Test
    void staleCaptureConsentDoesNotInterruptOrPersistAuthorityAndSuccessfulCaptureKeepsOriginSteps() {
        var fixture = fixture();
        String client = UUID.randomUUID().toString();
        fixture.runtime.claim(OWNER, fixture.draft.id(), 1, client);
        fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", new BrowserWorkspaceCommand("take", "take", null));
        fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", new BrowserWorkspaceCommand("record", "record", null, null, null, true, null, null));
        when(fixture.flows.workspace(any(), any(), any(), any(), any()))
                .thenReturn(new BrowserWorkspaceReply("WORKSPACE_COMMAND_REJECTED", List.of()));
        var stale = fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", new BrowserWorkspaceCommand("stale", "captureOrigin", null,
                null, null, null, "https://example.net", "old-document"));
        assertEquals("recording", JsonParser.parseString(stale.draft().editorJson()).getAsJsonObject().getAsJsonObject("recording").get("phase").getAsString());
        var step = new BrowserWorkspaceReply.Step(org.apache.hertzbeat.collector.runtime.browser.BrowserSemanticSteps.parse(
                JsonParser.parseString("""
                {"type":"navigate","target":"/next","sourceOrigin":"https://example.org","navigationOrigin":"https://example.net"}
                """).getAsJsonObject(), true));
        when(fixture.flows.workspace(any(), any(), any(), any(), any())).thenReturn(new BrowserWorkspaceReply(null, List.of(step), null, null, null,
                null, null, new BrowserWorkspaceReply.RecordingAuthentication(0, "complete"),
                new BrowserWorkspaceReply.RecordingBoundary("active", "https://example.net", "current-document", 1)));
        var captured = fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", new BrowserWorkspaceCommand("capture", "captureOrigin", null,
                null, null, null, "https://example.net", "current-document"));
        var recording = JsonParser.parseString(captured.draft().editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals(true, recording.get("originAware").getAsBoolean());
        assertEquals("https://example.net", recording.getAsJsonArray("captureSteps").get(0).getAsJsonObject().get("navigationOrigin").getAsString());
        org.junit.jupiter.api.Assertions.assertFalse(recording.has("recordingBoundary"));
        assertEquals("current-document", captured.reply().recordingBoundary().documentId());
        assertEquals("complete", recording.getAsJsonObject("authentication").get("state").getAsString());
    }

    @Test
    void transfersDocumentOnlyAfterRevokingThePreviousDesktopAndRotatesThePrivateExecutorClient() {
        var fixture = fixture();
        String first = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();
        var claimed = fixture.runtime.claim(OWNER, fixture.draft.id(), 1, first);
        fixture.runtime.command(OWNER, claimed.id(), first, "root", new BrowserWorkspaceCommand("take-1", "take", null));
        var executor = ArgumentCaptor.forClass(String.class);
        verify(fixture.flows).workspace(eq(RUN), eq("root"), eq("alice"), executor.capture(), any());
        assertNotEquals(first, executor.getValue());
        var current = fixture.store.get(OWNER, claimed.id());
        when(fixture.flows.prepareDocumentClaim(any(), any(), any(), any(), any(), anyBoolean()))
                .thenReturn(new BrowserWorkspaceReply(null, List.of()));
        fixture.runtime.claim(OWNER, current.id(), current.revision(), second);
        clearInvocations(fixture.flows);
        assertEquals("RECORDING_DOCUMENT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> fixture.runtime.command(OWNER, current.id(), first, "root", new BrowserWorkspaceCommand("old", "frame", null))).getMessage());
        verify(fixture.flows, never()).workspace(any(), any(), any(), any(), any());
        fixture.runtime.command(OWNER, current.id(), second, "root", new BrowserWorkspaceCommand("take-2", "take", null));
        var replacement = ArgumentCaptor.forClass(String.class);
        verify(fixture.flows).workspace(eq(RUN), eq("root"), eq("alice"), replacement.capture(), any());
        assertNotEquals(executor.getValue(), replacement.getValue());
        verify(fixture.flows, never()).execute(any(), any(), any(), any(), any(), any(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), any());
    }

    @Test
    void persistsSafeProgressButRejectsInterruptedPrefixAndRepeatedCommands() {
        var fixture = fixture();
        String client = UUID.randomUUID().toString();
        fixture.runtime.claim(OWNER, fixture.draft.id(), 1, client);
        fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", new BrowserWorkspaceCommand("take", "take", null));
        fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", new BrowserWorkspaceCommand("record", "record", null));
        var step = new BrowserWorkspaceReply.Step("tap", "Apply");
        when(fixture.flows.workspace(any(), any(), any(), any(), any())).thenReturn(new BrowserWorkspaceReply(null, List.of(step)));
        var command = new BrowserWorkspaceCommand("progress", "frame", null);
        fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", command);
        var recording = JsonParser.parseString(fixture.store.get(OWNER, fixture.draft.id()).editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals(1, recording.getAsJsonArray("captureSteps").size());
        assertEquals(0, recording.getAsJsonArray("steps").size());
        clearInvocations(fixture.flows);
        fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", command);
        verify(fixture.flows, never()).workspace(any(), any(), any(), any(), any());
        when(fixture.flows.workspace(any(), any(), any(), any(), any())).thenReturn(new BrowserWorkspaceReply(null, List.of(), null,
                null, null, "WORKSPACE_RECORDING_UNSUPPORTED"));
        fixture.runtime.command(OWNER, fixture.draft.id(), client, "root", new BrowserWorkspaceCommand("unsupported", "frame", null));
        var interrupted = JsonParser.parseString(fixture.store.get(OWNER, fixture.draft.id()).editorJson()).getAsJsonObject().getAsJsonObject("recording");
        assertEquals("interrupted", interrupted.get("phase").getAsString());
        assertEquals(1, interrupted.getAsJsonArray("captureSteps").size());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> fixture.runtime.ready(OWNER, fixture.draft.id(),
                fixture.store.get(OWNER, fixture.draft.id()).revision(), client));
    }

    @Test
    void rejectsDifferentDocumentClientBeforeTheCasWhenTheViewerIsConnectedAndPreservesRefresh() {
        var f = fixture();
        String client = UUID.randomUUID().toString();
        f.runtime.claim(OWNER, f.draft.id(), 1, client);
        f.runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("take", "take", null));
        f.runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("record", "record", null));
        var current = f.store.get(OWNER, f.draft.id());
        when(f.flows.prepareDocumentClaim(any(), any(), any(), any(), any(), anyBoolean()))
                .thenReturn(new BrowserWorkspaceReply("WORKSPACE_VIEWER_CONNECTED", List.of()));
        var denied = assertThrows(InspectionBrowserFlows.WorkspaceException.class,
                () -> f.runtime.claim(OWNER, current.id(), current.revision(), UUID.randomUUID().toString()));
        assertEquals(409, denied.status());
        assertEquals("WORKSPACE_VIEWER_CONNECTED", denied.getMessage());
        assertEquals(current, f.store.get(OWNER, current.id()));
        f.store.document(OWNER, current.id(), client);
        clearInvocations(f.flows);
        var refreshed = f.runtime.claim(OWNER, current.id(), current.revision(), client);
        assertEquals("recording", recording(refreshed).get("phase").getAsString());
        verify(f.flows, never()).prepareDocumentClaim(any(), any(), any(), any(), any(), anyBoolean());
        f.runtime.command(OWNER, current.id(), client, "root", new BrowserWorkspaceCommand("still-owned", "frame", null));
        verify(f.flows).workspace(eq(RUN), eq("root"), eq("alice"), any(), any());
    }

    @Test
    void checkpointsConfirmedStopStepsBeforeReportingFailedDesktopRotationWithoutTransferringTheDocument() {
        var f = fixture();
        String client = UUID.randomUUID().toString();
        f.runtime.claim(OWNER, f.draft.id(), 1, client);
        f.runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("take", "take", null));
        f.runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("record", "record", null));
        var current = f.store.get(OWNER, f.draft.id());
        when(f.flows.prepareDocumentClaim(any(), any(), any(), any(), any(), eq(true)))
                .thenReturn(new BrowserWorkspaceReply("WORKSPACE_ACTION_UNCONFIRMED", List.of(new BrowserWorkspaceReply.Step("tap", "Confirmed stop"))));
        String contender = UUID.randomUUID().toString();
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> f.runtime.claim(OWNER, current.id(), current.revision(), contender));
        var recovered = f.store.get(OWNER, current.id());
        assertEquals("interrupted", recording(recovered).get("phase").getAsString());
        assertEquals("Confirmed stop", recording(recovered).getAsJsonArray("captureSteps").get(0).getAsJsonObject().get("target").getAsString());
        assertEquals(0, recording(recovered).getAsJsonArray("steps").size());
        f.store.document(OWNER, current.id(), client);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.store.document(OWNER, current.id(), contender));
    }

    @ParameterizedTest
    @ValueSource(strings = {"idle", "review", "returned", "imported"})
    void interruptPreservesFinishedRecording(String phase) {
        var f = fixture();
        String client = UUID.randomUUID().toString();
        String id = f.draft.id();
        f.runtime.claim(OWNER, id, 1, client);
        f.runtime.command(OWNER, id, client, "root", new BrowserWorkspaceCommand("take", "take", null));
        var finished = f.store.update(OWNER, id, client, recording -> {
            recording.addProperty("phase", phase);
            if ("idle".equals(phase) || "review".equals(phase)) {
                var direct = new JsonObject();
                direct.addProperty("targetUrl", "https://example.org/");
                direct.addProperty("collectorIdentity", "fixture");
                direct.addProperty("state", "closed");
                recording.add("direct", direct);
            }
            if (!"idle".equals(phase)) {
                recording.add("steps", JsonParser.parseString("[{\"type\":\"tap\",\"target\":\"Saved button\"}]"));
            }
        });
        clearInvocations(f.flows);
        assertEquals(finished, f.runtime.interrupt(OWNER, id, finished.revision(), client));
        assertEquals(finished, f.store.get(OWNER, id));
        org.mockito.Mockito.verifyNoInteractions(f.flows);
    }

    @Test
    void staleInterruptPreservesLiveCapture() {
        var f = fixture();
        String client = UUID.randomUUID().toString();
        var claimed = f.runtime.claim(OWNER, f.draft.id(), 1, client);
        var active = f.runtime.command(OWNER, claimed.id(), client, "root", new BrowserWorkspaceCommand("record", "record", null)).draft();
        clearInvocations(f.flows);
        assertEquals("RECORDING_DRAFT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.runtime.interrupt(OWNER, active.id(), claimed.revision(), client)).getMessage());
        assertEquals(active, f.store.get(OWNER, active.id()));
        org.mockito.Mockito.verifyNoInteractions(f.flows);
    }

    @Test
    void idleTransferAndExplicitInterruptPreserveConfirmedCaptureWithoutPromotingItToSavedSteps() {
        var f = fixture();
        String client = UUID.randomUUID().toString();
        f.runtime.claim(OWNER, f.draft.id(), 1, client);
        f.runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("take", "take", null));
        f.runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("record", "record", null));
        var confirmed = List.of(new BrowserWorkspaceReply.Step("tap", "Confirmed stop"));
        when(f.flows.workspace(any(), any(), any(), any(), any())).thenReturn(new BrowserWorkspaceReply(null, confirmed));
        var interrupted = f.runtime.interrupt(OWNER, f.draft.id(), f.store.get(OWNER, f.draft.id()).revision(), client);
        assertEquals("interrupted", recording(interrupted).get("phase").getAsString());
        assertEquals(1, recording(interrupted).getAsJsonArray("captureSteps").size());
        assertEquals(0, recording(interrupted).getAsJsonArray("steps").size());
        f.runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("record-again", "record", null));
        when(f.flows.prepareDocumentClaim(any(), any(), any(), any(), any(), eq(true)))
                .thenReturn(new BrowserWorkspaceReply(null, confirmed));
        var current = f.store.get(OWNER, f.draft.id());
        String replacement = UUID.randomUUID().toString();
        var transferred = f.runtime.claim(OWNER, current.id(), current.revision(), replacement);
        assertEquals("interrupted", recording(transferred).get("phase").getAsString());
        assertEquals(1, recording(transferred).getAsJsonArray("captureSteps").size());
        assertEquals(0, recording(transferred).getAsJsonArray("steps").size());
        f.store.document(OWNER, current.id(), replacement);
    }

    @Test
    void doesNotReplayCachedSuccessfulCommandAfterTheWorkerHasClosed() {
        var f = fixture();
        String client = UUID.randomUUID().toString();
        f.runtime.claim(OWNER, f.draft.id(), 1, client);
        var command = new BrowserWorkspaceCommand("take", "take", null);
        f.runtime.command(OWNER, f.draft.id(), client, "root", command);
        when(f.flows.workspaces(RUN)).thenReturn(List.of());
        clearInvocations(f.flows);
        assertEquals(410, assertThrows(InspectionBrowserFlows.WorkspaceException.class,
                () -> f.runtime.command(OWNER, f.draft.id(), client, "root", command)).status());
        verify(f.flows, never()).workspace(any(), any(), any(), any(), any());
    }

    @Test
    void failedDocumentWriteRevokesTheReattachedInputGeneration() {
        var f = fixture();
        var store = spy(f.store);
        var runtime = new InspectionRecordingRuntime(store, f.flows);
        String scope = "direct-recording";
        String client = UUID.randomUUID().toString();
        String next = UUID.randomUUID().toString();
        String id = f.draft.id();
        when(f.flows.namespace(RUN, scope)).thenReturn(true);
        when(f.flows.workspaces(RUN)).thenReturn(List.of(scope));
        when(f.flows.workspaceOwned(eq(RUN), eq(scope), eq(OWNER), any(), any()))
                .thenReturn(new BrowserWorkspaceReply(null, List.of()));
        runtime.claim(OWNER, id, 1, client);
        runtime.command(OWNER, id, client, scope, new BrowserWorkspaceCommand("hold", "take", null));
        runtime.command(OWNER, id, client, scope, new BrowserWorkspaceCommand("begin", "record", null));
        var live = mock(InspectionBrowserFlows.DomainAccess.class);
        int revision = store.get(OWNER, id).revision();
        when(f.flows.reattachRecording(eq(id), eq(RUN), eq(scope), eq(OWNER), any(), any(), any()))
                .thenReturn(new InspectionBrowserFlows.RecordingHandoff(live, revision));
        doThrow(new IllegalStateException("write unavailable")).when(store).claim(OWNER, id, revision, next);
        assertThrows(IllegalStateException.class, () -> runtime.claim(OWNER, id, revision, next));
        verify(live).failClosed();
        verify(f.flows, never()).prepareDocumentClaim(any(), any(), any(), any(), any(), eq(true));
        assertEquals(client, store.internal(OWNER, id).editorSessionId());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.document(OWNER, id, next));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void retriesConfirmedTransferCheckpointAfterDatabaseFailureWithoutRestoringTheOldDesktopGeneration(boolean readFirst) {
        var f = fixture();
        var store = spy(f.store);
        var runtime = new InspectionRecordingRuntime(store, f.flows);
        String client = UUID.randomUUID().toString();
        runtime.claim(OWNER, f.draft.id(), 1, client);
        runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("take", "take", null));
        runtime.command(OWNER, f.draft.id(), client, "root", new BrowserWorkspaceCommand("record", "record", null));
        var current = store.get(OWNER, f.draft.id());
        when(f.flows.prepareDocumentClaim(any(), any(), any(), any(), any(), eq(true)))
                .thenReturn(new BrowserWorkspaceReply(null, List.of(new BrowserWorkspaceReply.Step("tap", "Confirmed before database failure"))));
        String contender = UUID.randomUUID().toString();
        doThrow(new IllegalStateException("checkpoint temporarily unavailable")).when(store)
                .claim(eq(OWNER), eq(current.id()), eq(current.revision()), eq(contender), any());
        assertThrows(IllegalStateException.class, () -> runtime.claim(OWNER, current.id(), current.revision(), contender));
        var replacement = ArgumentCaptor.forClass(String.class);
        verify(f.flows).prepareDocumentClaim(eq(RUN), eq("root"), eq("alice"), any(), replacement.capture(), eq(true));
        clearInvocations(f.flows);
        var direct = new InspectionDirectRecording(null, store, runtime, f.flows, null);
        if (readFirst) {
            var read = direct.get(OWNER, current.id());
            assertEquals("interrupted", recording(read).get("phase").getAsString());
            assertEquals(1, recording(read).getAsJsonArray("captureSteps").size());
        }
        runtime.command(OWNER, current.id(), client, "root", new BrowserWorkspaceCommand("recover", readFirst ? "frame" : "release", null));
        assertEquals("interrupted", recording(direct.get(OWNER, current.id())).get("phase").getAsString());
        var recovered = recording(store.get(OWNER, current.id()));
        assertEquals("interrupted", recovered.get("phase").getAsString());
        assertEquals("Confirmed before database failure", recovered.getAsJsonArray("captureSteps").get(0).getAsJsonObject().get("target").getAsString());
        assertEquals(0, recovered.getAsJsonArray("steps").size());
        store.document(OWNER, current.id(), client);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.document(OWNER, current.id(), contender));
        verify(f.flows).workspace(eq(RUN), eq("root"), eq("alice"), eq(replacement.getValue()), any());
        verify(f.flows, never()).prepareDocumentClaim(any(), any(), any(), any(), any(), anyBoolean());
    }

    private static JsonObject recording(InspectionRecordingStore.View view) {
        return JsonParser.parseString(view.editorJson()).getAsJsonObject().getAsJsonObject("recording");
    }

    private static InspectionRecordingStore.View linkedDraft(InspectionEditorCheckpointStore checkpoints, InspectionRecordingStore store,
            InspectionRecordingStore.Owner owner) {
        var source = checkpoints.save(owner.principal(), new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(),
                null, 0, EDITOR, UUID.randomUUID().toString()));
        return store.create(owner, new InspectionRecordingStore.Create(source.id(), 1, RUN, UUID.randomUUID().toString()));
    }

    private static Fixture fixture() {
        var checkpoints = InspectionRecordingCheckpointTest.store(InspectionRecordingCheckpointTest.source());
        var store = new InspectionRecordingStore(checkpoints);
        var draft = linkedDraft(checkpoints, store, OWNER);
        var flows = mock(InspectionBrowserFlows.class);
        when(flows.workspaces(RUN)).thenReturn(List.of("root"));
        when(flows.workspace(any(), any(), any(), any(), any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        return new Fixture(store, flows, draft, new InspectionRecordingRuntime(store, flows));
    }

    private record Fixture(InspectionRecordingStore store, InspectionBrowserFlows flows, InspectionRecordingStore.View draft,
                           InspectionRecordingRuntime runtime) { }
}
