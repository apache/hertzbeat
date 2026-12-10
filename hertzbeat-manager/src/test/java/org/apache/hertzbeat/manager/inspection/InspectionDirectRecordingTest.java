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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class InspectionDirectRecordingTest {
    private static final String URL = "http://127.0.0.1:4200/.tmp/recording-fixture.html";
    private static final String CONTENT = "{\"name\":\"Recorded fixture\",\"nodeId\":\"\",\"canvas\":{\"nodes\":["
            + "{\"id\":\"open\",\"type\":\"openPage\",\"data\":{\"targetUrl\":\"" + URL + "\"}},"
            + "{\"id\":\"check\",\"type\":\"naturalCheck\",\"data\":{\"prompt\":\"Expected marker\"}}],\"edges\":[]}}";
    private static final InspectionRecordingStore.Owner OWNER = new InspectionRecordingStore.Owner("alice", "workspace-a");

    @Test
    void preservesPublicInitialRouteInDraftAndRejectsPrivateSuffixes() {
        for (String suffix : List.of("?page=2#/list", "#", "?tab=metrics&env=prod", "#/dashboard", "#/dashboard?env=qa&tab=logs")) {
            String target = URL + suffix;
            var start = new InspectionDirectRecording.Start(UUID.randomUUID().toString(), target,
                    CommonConstants.MAIN_COLLECTOR_NODE, CONTENT.replace(URL, target));
            var draft = fixture().direct.start(OWNER, start);
            assertEquals("started", state(draft));
            assertEquals(target, InspectionRecordingAuthentication.target(content(draft)));
        }
        var f = fixture();
        for (String rejected : List.of(URL + "?", URL + "?page=1&token=x", URL + "?page=10000", URL + "?env=prod#/dashboard?env=qa",
                URL + "#/private", URL + "/callback?page=1", URL + "/%61uth?page=2",
                "https://auth.example.org/orders?page=2", "https://user:synthetic@example.org/orders?page=2")) {
            var input = new InspectionDirectRecording.Start(UUID.randomUUID().toString(), rejected,
                    CommonConstants.MAIN_COLLECTOR_NODE, CONTENT.replace(URL, rejected));
            assertEquals("INVALID_DIRECT_RECORDING_TARGET",
                    assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.direct.start(OWNER, input)).getMessage());
        }
    }

    @Test
    void startsBrowserWithoutWorkflowOrTrialAndReplaysCreation() {
        var f = fixture();
        var input = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, input);
        var second = f.direct.start(OWNER, input);
        assertEquals(first.id(), second.id());
        assertEquals("started", state(second));
        assertEquals("direct-recording", content(second).getAsJsonObject("recording").get("scope").getAsString());
        assertEquals(null, first.workflowId());
        assertEquals(0, first.baseDraftVersion());
        verify(f.flows, times(1)).executeRecording(anyString(), eq("direct-recording"), anyString(), eq("open"), any(),
                eq(null), anyLong(), eq(30_000L), any());
        var sequence = inOrder(f.flows);
        sequence.verify(f.flows).executeRecording(anyString(), eq("direct-recording"), anyString(), eq("open"), any(),
                eq(null), anyLong(), eq(30_000L), any());
        sequence.verify(f.flows).executeRecording(anyString(), eq("direct-recording"), anyString(), eq("ready"), any(),
                eq(null), anyLong(), anyLong(), any());
        sequence.verify(f.flows).workspace(anyString(), eq("direct-recording"), anyString(), anyString(), any());
        assertFalse(second.editorJson().contains("editorSessionId"));
    }

    @Test
    void firstRecordingWriterKeepsItsBrowserAcrossRecoveredCreates() {
        var f = fixture();
        String request = UUID.randomUUID().toString();
        String creator = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        var started = f.direct.start(OWNER, new InspectionDirectRecording.Start(request, URL, CommonConstants.MAIN_COLLECTOR_NODE, CONTENT, creator));
        assertEquals("started", state(started));
        assertFalse(started.editorJson().contains(creator));
        assertTrue(content(f.direct.get(OWNER, started.id())).getAsJsonObject("recording").getAsJsonObject("direct").has("initialClaim"));

        var replay = f.direct.start(OWNER, new InspectionDirectRecording.Start(request, URL, CommonConstants.MAIN_COLLECTOR_NODE, CONTENT, second));
        assertEquals(started.id(), replay.id());
        assertEquals(started.revision(), replay.revision());
        assertEquals(started.id(), f.direct.start(OWNER, input(request)).id());
        for (var stale : List.of(second, request)) {
            assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.store.document(OWNER, started.id(), stale));
        }
        f.store.document(OWNER, started.id(), creator);
        var firstClaim = f.runtime.claim(OWNER, started.id(), started.revision(), creator);
        verify(f.flows, never()).prepareDocumentClaim(any(), any(), any(), any(), any(), eq(false));
        assertFalse(content(f.direct.get(OWNER, started.id())).getAsJsonObject("recording").getAsJsonObject("direct").has("initialClaim"));

        when(f.flows.prepareDocumentClaim(any(), any(), any(), any(), any(), eq(false)))
                .thenReturn(new BrowserWorkspaceReply("WORKSPACE_VIEWER_CONNECTED", List.of()));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> f.runtime.claim(OWNER, started.id(), firstClaim.revision(), second));
        f.store.document(OWNER, started.id(), creator);
        when(f.flows.prepareDocumentClaim(any(), any(), any(), any(), any(), eq(false)))
                .thenReturn(new BrowserWorkspaceReply(null, List.of()));
        f.runtime.claim(OWNER, started.id(), firstClaim.revision(), second);
        f.store.document(OWNER, started.id(), second);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.store.document(OWNER, started.id(), creator));
    }

    @Test
    void namespaceStartupHasOneBoundedMinuteAndKeepsTheOriginalRootDeadline() {
        var f = fixture();
        var properties = new org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties();
        properties.setRecordingEgressMode("namespace");
        var opened = mock(BrowserVisualResult.class);
        when(opened.passed()).thenReturn(true);
        when(f.flows.executeOwned(any(), anyString(), anyString(), anyString(), any(), anyLong(), anyLong(), any())).thenReturn(opened);
        when(f.flows.namespace(anyString(), anyString())).thenReturn(true);
        when(f.flows.workspaceOwned(anyString(), anyString(), any(), anyString(), any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var direct = new InspectionDirectRecording(f.checkpoints, f.store, f.runtime, f.flows, f.gateway, properties);
        long now = System.currentTimeMillis();
        var draft = direct.start(OWNER, input(UUID.randomUUID().toString()));
        assertEquals("started", state(draft));
        var deadline = org.mockito.ArgumentCaptor.forClass(Long.class);
        var startup = org.mockito.ArgumentCaptor.forClass(Long.class);
        verify(f.flows).executeOwned(eq(OWNER), anyString(), eq("direct-recording"), anyString(), any(), deadline.capture(), startup.capture(), any());
        assertTrue(startup.getValue() >= now + 59000 && startup.getValue() <= now + 61000);
        assertTrue(deadline.getValue() >= now + 1799000);
        assertTrue(startup.getValue() <= deadline.getValue());
        verify(f.flows, never()).executeRecording(anyString(), anyString(), anyString(), eq("open"), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void marksNewAndRestartedRecordingBrowsersAsManualOnlyWithoutModelOrReplayedSteps() {
        var f = fixture();
        var input = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, input);
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        f.direct.restart(OWNER, first.id(), new InspectionDirectRecording.Restart(
                UUID.randomUUID().toString(), input.requestId(), first.revision()));
        var phases = org.mockito.ArgumentCaptor.forClass(String.class);
        var tasks = org.mockito.ArgumentCaptor.forClass(com.google.gson.JsonObject.class);
        verify(f.flows, times(4)).executeRecording(anyString(), eq("direct-recording"), anyString(), phases.capture(), tasks.capture(),
                eq(null), anyLong(), anyLong(), any());
        assertEquals(List.of("open", "ready", "open", "ready"), phases.getAllValues());
        for (var task : tasks.getAllValues()) {
            assertTrue(task.has("manualOnly") && task.get("manualOnly").getAsBoolean());
            assertEquals(java.util.Set.of("url", "manualOnly"), task.keySet());
            assertEquals(URL, task.get("url").getAsString());
        }
    }

    @Test
    void persistsTheThirtyMinuteRootDeadlineWithoutExtendingItOnRepeatedStart() {
        var f = fixture();
        var input = input(UUID.randomUUID().toString());
        long before = System.currentTimeMillis();
        var first = f.direct.start(OWNER, input);
        var direct = content(first).getAsJsonObject("recording").getAsJsonObject("direct");
        assertTrue(direct.has("expiresAt"));
        long expiry = direct.get("expiresAt").getAsLong();
        assertTrue(expiry >= before + 30 * 60_000L);
        assertTrue(expiry <= System.currentTimeMillis() + 30 * 60_000L);
        var deadline = org.mockito.ArgumentCaptor.forClass(Long.class);
        verify(f.flows, times(2)).executeRecording(anyString(), eq("direct-recording"), anyString(), anyString(), any(), eq(null),
                deadline.capture(), anyLong(), any());
        assertEquals(List.of(expiry, expiry), deadline.getAllValues());
        assertEquals(first, f.direct.start(OWNER, input));
    }

    @Test
    void rootExpiryClosesTheScopeAndRetainsConfirmedCaptureWithTheSpecificReason() {
        var f = fixture();
        var input = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, input);
        f.store.update(OWNER, first.id(), input.requestId(), value -> {
            value.getAsJsonObject("direct").addProperty("expiresAt", 1L);
            value.addProperty("phase", "recording");
            value.add("captureSteps", JsonParser.parseString("[{\"type\":\"tap\",\"target\":\"Confirmed\"}]"));
        });
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        var expired = f.direct.get(OWNER, first.id());
        var recording = content(expired).getAsJsonObject("recording");
        assertEquals("closed", state(expired));
        assertEquals("interrupted", recording.get("phase").getAsString());
        assertEquals("DIRECT_RECORDING_EXPIRED", recording.get("errorCode").getAsString());
        assertEquals(1, recording.getAsJsonArray("captureSteps").size());
        assertEquals(0, recording.getAsJsonArray("steps").size());
        assertEquals(expired, f.direct.get(OWNER, first.id()));
    }

    @Test
    void configuredDeadlineIsRenewedOnlyByAnExplicitRestartAndPubliclyPreserved() {
        var f = fixture();
        var properties = new org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties();
        properties.setDirectRecordingTimeout(java.time.Duration.ofMinutes(45));
        var direct = new InspectionDirectRecording(f.checkpoints, f.store, f.runtime, f.flows, f.gateway, properties);
        var input = input(UUID.randomUUID().toString());
        long before = System.currentTimeMillis();
        var first = direct.start(OWNER, input);
        long expiry = content(first).getAsJsonObject("recording").getAsJsonObject("direct").get("expiresAt").getAsLong();
        assertTrue(expiry >= before + 45 * 60_000L);
        assertTrue(expiry <= System.currentTimeMillis() + 45 * 60_000L);
        var old = f.store.update(OWNER, first.id(), input.requestId(), value -> value.getAsJsonObject("direct").addProperty("expiresAt", 1L));
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        var restarted = direct.restart(OWNER, first.id(), new InspectionDirectRecording.Restart(
                UUID.randomUUID().toString(), input.requestId(), old.revision()));
        assertTrue(content(restarted).getAsJsonObject("recording").getAsJsonObject("direct").get("expiresAt").getAsLong() >= expiry);
        assertFalse(content(restarted).getAsJsonObject("recording").getAsJsonObject("direct").has("restarts"));
    }

    @Test
    void legacyDraftsWithoutExpiryRemainReadableAndCleanupRetriesKeepTheExpiryReason() {
        var f = fixture();
        var input = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, input);
        f.store.update(OWNER, first.id(), input.requestId(), value -> value.getAsJsonObject("direct").remove("expiresAt"));
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        assertEquals("started", state(f.direct.get(OWNER, first.id())));
        f.store.update(OWNER, first.id(), input.requestId(), value -> value.getAsJsonObject("direct").addProperty("expiresAt", 1L));
        var pending = f.direct.get(OWNER, first.id());
        assertEquals("interrupted", state(pending));
        assertEquals("DIRECT_RECORDING_EXPIRED", content(pending).getAsJsonObject("recording").get("errorCode").getAsString());
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        var closed = f.direct.get(OWNER, first.id());
        assertEquals("closed", state(closed));
        assertEquals("DIRECT_RECORDING_EXPIRED", content(closed).getAsJsonObject("recording").get("errorCode").getAsString());
    }

    @Test
    void anAdvancedDocumentOrManagerRestartDoesNotOpenAnotherBrowser() {
        var f = fixture();
        var input = input(UUID.randomUUID().toString());
        var started = f.direct.start(OWNER, input);
        var client = UUID.randomUUID().toString();
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        assertFalse(content(started).getAsJsonObject("recording").getAsJsonObject("direct").has("initialClaim"));
        assertTrue(content(f.direct.get(OWNER, started.id())).getAsJsonObject("recording").getAsJsonObject("direct").has("initialClaim"));
        var claimed = f.store.claim(OWNER, started.id(), started.revision(), client);
        assertFalse(content(f.direct.get(OWNER, started.id())).getAsJsonObject("recording").getAsJsonObject("direct").has("initialClaim"));
        var otherFlows = mock(InspectionBrowserFlows.class);
        var recreated = new InspectionDirectRecording(f.checkpoints, f.store,
                new InspectionRecordingRuntime(f.store, otherFlows), otherFlows, f.gateway);
        assertEquals(claimed, recreated.start(OWNER, input));
        verify(otherFlows, never()).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.store.get(
                new InspectionRecordingStore.Owner("alice", "workspace-b"), started.id()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.store.get(new InspectionRecordingStore.Owner("bob", "workspace-a"), started.id()));
    }

    @Test
    void changedParametersAndUnsupportedCollectorsCannotReuseTheRequest() {
        var f = fixture();
        String request = UUID.randomUUID().toString();
        f.direct.start(OWNER, input(request));
        assertThrows(RuntimeException.class, () -> f.direct.start(OWNER,
                new InspectionDirectRecording.Start(request, URL + "/other", CommonConstants.MAIN_COLLECTOR_NODE,
                        CONTENT.replace(URL, URL + "/other"))));
        assertThrows(RuntimeException.class, () -> f.direct.start(OWNER,
                new InspectionDirectRecording.Start(UUID.randomUUID().toString(), URL, "remote-unavailable", CONTENT)));
        verify(f.flows, times(2)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void rejectsMalformedEditorStructureBeforeBrowserAdmission() {
        var f = fixture();
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.direct.start(OWNER,
                new InspectionDirectRecording.Start(UUID.randomUUID().toString(), URL, CommonConstants.MAIN_COLLECTOR_NODE, "{}")));
        verify(f.flows, never()).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void recordsTheTargetDnsFailureAfterConfirmedStartupCleanup() {
        var f = fixture();
        var properties = new org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties();
        properties.setRecordingEgressMode("namespace");
        when(f.flows.executeOwned(any(), anyString(), anyString(), anyString(), any(), anyLong(), anyLong(), any()))
                .thenThrow(new IllegalArgumentException("BROWSER_TARGET_DNS_UNRESOLVED"));
        when(f.flows.closeScope(anyString(), anyString())).thenReturn(true);
        var direct = new InspectionDirectRecording(f.checkpoints, f.store, f.runtime, f.flows, f.gateway, properties);
        var result = direct.start(OWNER, input(UUID.randomUUID().toString()));
        assertEquals("interrupted", state(result));
        assertEquals("BROWSER_TARGET_DNS_UNRESOLVED", content(result).getAsJsonObject("recording").get("errorCode").getAsString());
    }

    @ParameterizedTest
    @CsvSource({
        "NAVIGATION_ERR_CONNECTION_REFUSED, PAGE_LOAD_FAILED",
        "NAVIGATION_FAILURE, PAGE_LOAD_FAILED",
        "PAGE_LOAD_FAILED, PAGE_LOAD_FAILED",
        "BROWSER_TARGET_DNS_UNRESOLVED, BROWSER_TARGET_DNS_UNRESOLVED",
        "UNCLASSIFIED, BROWSER_DOMAIN_START_FAILED"
    })
    void reportsTheNamespaceOpenFailureAfterConfirmedCleanup(String failureKind, String expectedCode) {
        var f = fixture();
        var properties = new org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties();
        properties.setRecordingEgressMode("namespace");
        var rejected = mock(BrowserVisualResult.class);
        when(rejected.stage()).thenReturn("NAVIGATION");
        when(rejected.failureKind()).thenReturn(failureKind);
        when(f.flows.executeOwned(any(), anyString(), anyString(), anyString(), any(), anyLong(), anyLong(), any()))
                .thenReturn(rejected);
        when(f.flows.closeScope(anyString(), anyString())).thenReturn(true);
        var direct = new InspectionDirectRecording(f.checkpoints, f.store, f.runtime, f.flows, f.gateway, properties);
        var result = direct.start(OWNER, input(UUID.randomUUID().toString()));
        assertEquals("interrupted", state(result));
        assertEquals(expectedCode, content(result).getAsJsonObject("recording").get("errorCode").getAsString());
        verify(f.flows).closeScope(anyString(), eq("direct-recording"));
    }

    @Test
    void identifiesUnavailableRecordingCapacityForAnEditableRetry() {
        var f = fixture();
        when(f.flows.closeScope(anyString(), anyString())).thenReturn(true);
        when(f.flows.executeRecording(anyString(), anyString(), anyString(), eq("open"),
                any(), any(), anyLong(), anyLong(), any())).thenThrow(new IllegalArgumentException("BROWSER_SCOPE_BUSY"));
        var result = f.direct.start(OWNER, input(UUID.randomUUID().toString()));
        assertEquals("interrupted", state(result));
        assertEquals("BROWSER_SCOPE_BUSY", content(result).getAsJsonObject("recording").get("errorCode").getAsString());
    }

    @Test
    void failedStartupIsDurableAndDoesNotReplayTheNavigation() {
        var f = fixture();
        when(f.flows.executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any()))
                .thenThrow(new IllegalArgumentException("BROWSER_FLOW_UNAVAILABLE"));
        var input = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, input);
        assertEquals("interrupted", state(first));
        assertEquals("interrupted", content(first).getAsJsonObject("recording").get("phase").getAsString());
        assertEquals(first, f.direct.start(OWNER, input));
        verify(f.flows, times(1)).closeScope(anyString(), eq("direct-recording"));
        verify(f.flows, times(1)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void retriesUnconfirmedCleanupAfterStartupHasAlreadyFailed() {
        var f = fixture();
        when(f.flows.executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any()))
                .thenThrow(new IllegalArgumentException("BROWSER_FLOW_UNAVAILABLE"));
        var first = f.direct.start(OWNER, input(UUID.randomUUID().toString()));
        assertEquals("interrupted", state(first));
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        f.direct.reconcileInactive();
        assertEquals("closed", state(f.store.get(OWNER, first.id())));
        verify(f.flows, times(2)).closeScope(anyString(), eq("direct-recording"));
        verify(f.flows, times(1)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void keepsNewerSourceWritesAndFencesSessionCloseByTheDocumentOwner() {
        var f = fixture();
        var request = input(UUID.randomUUID().toString());
        var started = f.direct.start(OWNER, request);
        String sourceId = content(started).getAsJsonObject("recording").get("sourceCheckpointId").getAsString();
        var source = f.checkpoints.get(OWNER.principal(), sourceId);
        var newer = f.checkpoints.save(OWNER.principal(), new InspectionEditorCheckpointStore.Write(sourceId, source.revision(),
                source.editorSessionId(), UUID.randomUUID().toString(), null, 0, CONTENT.replace("Recorded fixture", "Newer unsaved draft"), null));
        assertEquals(started, f.direct.start(OWNER, request));
        assertEquals(newer, f.checkpoints.get(OWNER.principal(), sourceId));
        String client = UUID.randomUUID().toString();
        var claimed = f.store.claim(OWNER, started.id(), started.revision(), client);
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.direct.close(OWNER, started.id(), UUID.randomUUID().toString(), claimed.revision()));
        verify(f.flows, never()).closeScope(anyString(), anyString());
        var edited = f.store.edit(OWNER, started.id(), new InspectionRecordingStore.Edit(claimed.revision(), client,
                "[{\"type\":\"tap\",\"target\":\"Apply\"}]", "check", "direct-recording"));
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        var closed = f.direct.close(OWNER, edited.id(), client, edited.revision());
        assertEquals("closed", state(closed));
        assertEquals(1, content(closed).getAsJsonObject("recording").getAsJsonArray("steps").size());
        assertEquals(closed, f.direct.close(OWNER, edited.id(), client, edited.revision()));
        verify(f.flows, times(1)).closeScope(anyString(), eq("direct-recording"));
    }

    @Test
    void explicitlyRestartsTheSameDocumentWithNewRunWithoutReplayingConfirmedSteps() {
        var f = fixture();
        var start = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, start);
        var saved = f.store.edit(OWNER, first.id(), new InspectionRecordingStore.Edit(first.revision(), start.requestId(),
                "[{\"type\":\"tap\",\"target\":\"Reviewed\"}]", "check", "direct-recording"));
        f.runtime.command(OWNER, saved.id(), start.requestId(), "direct-recording", new BrowserWorkspaceCommand("record", "record", null));
        when(f.flows.workspace(anyString(), anyString(), anyString(), anyString(), any()))
                .thenReturn(new BrowserWorkspaceReply(null, List.of(new BrowserWorkspaceReply.Step("tap", "Confirmed capture"))));
        f.runtime.command(OWNER, saved.id(), start.requestId(), "direct-recording", new BrowserWorkspaceCommand("capture", "frame", null));
        var current = f.store.get(OWNER, saved.id());
        var before = content(current).getAsJsonObject("recording").deepCopy();
        String oldRun = before.get("runId").getAsString();
        when(f.flows.workspaces(oldRun)).thenReturn(List.of());
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        var request = new InspectionDirectRecording.Restart(UUID.randomUUID().toString(), start.requestId(), current.revision());
        var restarted = f.direct.restart(OWNER, current.id(), request);
        var after = content(restarted).getAsJsonObject("recording");
        assertEquals(first.id(), restarted.id());
        assertNotEquals(oldRun, after.get("runId").getAsString());
        assertEquals(before.get("sourceCheckpointId"), after.get("sourceCheckpointId"));
        assertEquals(before.get("steps"), after.get("steps"));
        assertEquals(before.get("captureSteps"), after.get("captureSteps"));
        assertEquals("review", after.get("phase").getAsString());
        assertEquals("started", state(restarted));
        assertEquals(restarted, f.direct.restart(OWNER, current.id(), request));
        var recreated = new InspectionDirectRecording(f.checkpoints, f.store, f.runtime, f.flows, f.gateway);
        assertEquals(restarted, recreated.restart(OWNER, current.id(), request));
        verify(f.flows, times(4)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
        var parameters = org.mockito.ArgumentCaptor.forClass(com.google.gson.JsonObject.class);
        verify(f.flows, times(2)).executeRecording(anyString(), eq("direct-recording"), anyString(), eq("open"), parameters.capture(),
                eq(null), anyLong(), anyLong(), any());
        assertTrue(parameters.getAllValues().stream().noneMatch(value -> value.has("steps")));
    }

    @Test
    void refusesRestartForLiveScopeStaleRevisionOrForeignDocumentClient() {
        var f = fixture();
        var start = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, start);
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        var request = new InspectionDirectRecording.Restart(UUID.randomUUID().toString(), start.requestId(), first.revision());
        assertEquals("DIRECT_RECORDING_ACTIVE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.direct.restart(OWNER, first.id(), request)).getMessage());
        when(f.flows.workspaces(anyString())).thenReturn(List.of());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.direct.restart(OWNER, first.id(),
                new InspectionDirectRecording.Restart(UUID.randomUUID().toString(), UUID.randomUUID().toString(), first.revision())));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.direct.restart(OWNER, first.id(),
                new InspectionDirectRecording.Restart(UUID.randomUUID().toString(), start.requestId(), first.revision() - 1)));
        verify(f.flows, never()).closeScope(anyString(), anyString());
        verify(f.flows, times(2)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void closesAnExpiredRecordingEvenWhenStopCannotReachTheWorkerAndRetainsConfirmedCapture() {
        var f = fixture();
        var start = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, start);
        f.runtime.command(OWNER, first.id(), start.requestId(), "direct-recording", new BrowserWorkspaceCommand("record", "record", null));
        when(f.flows.workspace(anyString(), anyString(), anyString(), anyString(), any()))
                .thenReturn(new BrowserWorkspaceReply(null, List.of(new BrowserWorkspaceReply.Step("tap", "Confirmed capture"))));
        f.runtime.command(OWNER, first.id(), start.requestId(), "direct-recording", new BrowserWorkspaceCommand("capture", "frame", null));
        when(f.flows.workspace(anyString(), anyString(), anyString(), anyString(), any()))
                .thenThrow(new InspectionBrowserFlows.WorkspaceException(410, "WORKSPACE_CLOSED"));
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        var current = f.store.get(OWNER, first.id());
        var closed = f.direct.close(OWNER, first.id(), start.requestId(), current.revision());
        assertEquals("closed", state(closed));
        assertEquals("interrupted", content(closed).getAsJsonObject("recording").get("phase").getAsString());
        assertEquals(1, content(closed).getAsJsonObject("recording").getAsJsonArray("captureSteps").size());
        verify(f.flows).closeScope(anyString(), eq("direct-recording"));
    }

    @Test
    void restartReceiptSurvivesFailedStartupAndRejectsChangedRetryParameters() {
        var f = fixture();
        var start = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, start);
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        when(f.flows.executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any()))
                .thenThrow(new IllegalArgumentException("BROWSER_FLOW_UNAVAILABLE"));
        var request = new InspectionDirectRecording.Restart(UUID.randomUUID().toString(), start.requestId(), first.revision());
        var failed = f.direct.restart(OWNER, first.id(), request);
        assertEquals("interrupted", state(failed));
        var checkpoint = f.store.internal(OWNER, failed.id());
        assertEquals(1, InspectionRecordingStore.content(checkpoint).getAsJsonObject("recording")
                .getAsJsonObject("direct").getAsJsonArray("restarts").size());
        assertEquals(java.util.Set.of("targetUrl", "collectorIdentity", "state", "expiresAt"),
                content(failed).getAsJsonObject("recording").getAsJsonObject("direct").keySet());
        assertEquals(failed, f.store.get(OWNER, failed.id()));
        assertEquals(checkpoint, f.store.internal(OWNER, failed.id()));
        assertEquals(failed, f.direct.restart(OWNER, first.id(), request));
        assertEquals("RECORDING_RESTART_REQUEST_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.direct.restart(OWNER, first.id(), new InspectionDirectRecording.Restart(
                        request.requestId(), request.clientId(), failed.revision()))).getMessage());
        verify(f.flows, times(3)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void restartRequiresConfirmedCleanupAndCannotReopenReturnedSteps() {
        var f = fixture();
        var start = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, start);
        var request = new InspectionDirectRecording.Restart(UUID.randomUUID().toString(), start.requestId(), first.revision());
        assertEquals("DIRECT_RECORDING_CLEANUP_PENDING", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.direct.restart(OWNER, first.id(), request)).getMessage());
        assertEquals(first, f.store.get(OWNER, first.id()));
        var edited = f.store.edit(OWNER, first.id(), new InspectionRecordingStore.Edit(first.revision(), start.requestId(),
                "[{\"type\":\"tap\",\"target\":\"Reviewed\"}]", "check", "direct-recording"));
        var returned = f.runtime.ready(OWNER, first.id(), edited.revision(), start.requestId());
        assertEquals("RECORDING_DRAFT_CONFLICT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.direct.restart(OWNER, first.id(), new InspectionDirectRecording.Restart(
                        UUID.randomUUID().toString(), start.requestId(), returned.revision()))).getMessage());
        verify(f.flows, times(2)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void readsAndScheduledReconciliationConvergeExpiredDirectStateWithoutLosingConfirmedSteps() {
        var f = fixture();
        var start = input(UUID.randomUUID().toString());
        var first = f.direct.start(OWNER, start);
        f.runtime.command(OWNER, first.id(), start.requestId(), "direct-recording", new BrowserWorkspaceCommand("record", "record", null));
        when(f.flows.workspace(anyString(), anyString(), anyString(), anyString(), any()))
                .thenReturn(new BrowserWorkspaceReply(null, List.of(new BrowserWorkspaceReply.Step("tap", "Confirmed capture"))));
        f.runtime.command(OWNER, first.id(), start.requestId(), "direct-recording", new BrowserWorkspaceCommand("capture", "frame", null));
        var captured = f.store.get(OWNER, first.id());
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        f.direct.reconcileInactive();
        assertEquals(captured, f.store.get(OWNER, first.id()));
        when(f.flows.workspaces(anyString())).thenReturn(List.of());
        var pending = f.direct.get(OWNER, first.id());
        assertEquals("interrupted", state(pending));
        assertEquals("DIRECT_RECORDING_CLEANUP_PENDING", content(pending).getAsJsonObject("recording").get("errorCode").getAsString());
        when(f.flows.closeScope(anyString(), eq("direct-recording"))).thenReturn(true);
        f.direct.reconcileInactive();
        var closed = f.direct.get(OWNER, first.id());
        assertEquals("closed", state(closed));
        assertEquals("interrupted", content(closed).getAsJsonObject("recording").get("phase").getAsString());
        assertEquals(content(captured).getAsJsonObject("recording").get("captureSteps"),
                content(closed).getAsJsonObject("recording").get("captureSteps"));
        assertEquals(closed, f.direct.get(OWNER, first.id()));
    }

    @Test
    void shutdownSettlesEveryOwnedDocumentEvenWhenOneCleanupThrowsAndStopsAdmission() {
        var f = fixture();
        var first = f.direct.start(OWNER, input(UUID.randomUUID().toString()));
        var second = f.direct.start(OWNER, input(UUID.randomUUID().toString()));
        String firstRun = content(first).getAsJsonObject("recording").get("runId").getAsString();
        String secondRun = content(second).getAsJsonObject("recording").get("runId").getAsString();
        when(f.flows.close(firstRun)).thenThrow(new IllegalStateException("cleanup unavailable"));
        when(f.flows.close(secondRun)).thenReturn(true);
        f.direct.shutdown();
        assertEquals("interrupted", state(f.store.get(OWNER, first.id())));
        assertEquals("DIRECT_RECORDING_CLEANUP_PENDING", content(f.store.get(OWNER, first.id()))
                .getAsJsonObject("recording").get("errorCode").getAsString());
        assertEquals("closed", state(f.store.get(OWNER, second.id())));
        verify(f.flows).close(firstRun);
        verify(f.flows).close(secondRun);
        assertEquals("DIRECT_RECORDING_UNAVAILABLE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.direct.start(OWNER, input(UUID.randomUUID().toString()))).getMessage());
        verify(f.flows, times(4)).executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any());
    }

    @Test
    void onlyConfirmedNamespaceCloseSealsServerPrivateProvenanceAndRestartInvalidatesIt() {
        var f = fixture();
        var properties = new org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties();
        properties.setRecordingEgressMode("namespace");
        var opened = mock(BrowserVisualResult.class);
        when(opened.passed()).thenReturn(true);
        when(f.flows.executeOwned(any(), anyString(), anyString(), anyString(), any(), anyLong(), anyLong(), any())).thenReturn(opened);
        when(f.flows.namespace(anyString(), anyString())).thenReturn(true);
        when(f.flows.workspaceOwned(anyString(), anyString(), any(), anyString(), any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var direct = new InspectionDirectRecording(f.checkpoints, f.store, f.runtime, f.flows, f.gateway, properties);
        var request = input(UUID.randomUUID().toString());
        var started = direct.start(OWNER, request);
        var saved = f.store.edit(OWNER, started.id(), new InspectionRecordingStore.Edit(started.revision(), request.requestId(),
                "[{\"type\":\"tap\",\"target\":\"Reviewed\"}]", "check", "direct-recording"));
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        when(f.flows.closeRecordingScope(anyString(), eq("direct-recording"), eq(started.id()))).thenReturn(true);
        var closed = direct.close(OWNER, started.id(), request.requestId(), saved.revision());
        var privateState = f.store.authorizationContent(OWNER, started.id()).getAsJsonObject("recording");
        assertTrue(privateState.getAsJsonObject("direct").get("provenanceComplete").getAsBoolean());
        assertEquals(privateState.get("runId"), privateState.getAsJsonObject("direct").get("provenanceRunId"));
        assertFalse(closed.editorJson().contains("provenanceComplete"));
        assertFalse(closed.editorJson().contains("provenanceRunId"));
        when(f.flows.workspaces(anyString())).thenReturn(List.of());
        when(f.flows.closeScope(anyString(), anyString())).thenReturn(true);
        direct.restart(OWNER, closed.id(), new InspectionDirectRecording.Restart(UUID.randomUUID().toString(), request.requestId(), closed.revision()));
        assertFalse(f.store.authorizationContent(OWNER, closed.id()).getAsJsonObject("recording")
                .getAsJsonObject("direct").get("provenanceComplete").getAsBoolean());
    }

    @Test
    void failedSealNeverPublishesCompleteEvenIfBrowserCleanupLaterSucceeds() {
        var f = fixture();
        var properties = new org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties();
        properties.setRecordingEgressMode("namespace");
        var opened = mock(BrowserVisualResult.class);
        when(opened.passed()).thenReturn(true);
        when(f.flows.executeOwned(any(), anyString(), anyString(), anyString(), any(), anyLong(), anyLong(), any())).thenReturn(opened);
        when(f.flows.namespace(anyString(), anyString())).thenReturn(true);
        when(f.flows.workspaceOwned(anyString(), anyString(), any(), anyString(), any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var direct = new InspectionDirectRecording(f.checkpoints, f.store, f.runtime, f.flows, f.gateway, properties);
        var request = input(UUID.randomUUID().toString());
        var started = direct.start(OWNER, request);
        var saved = f.store.edit(OWNER, started.id(), new InspectionRecordingStore.Edit(started.revision(), request.requestId(),
                "[{\"type\":\"tap\",\"target\":\"Reviewed\"}]", "check", "direct-recording"));
        when(f.flows.workspaces(anyString())).thenReturn(List.of("direct-recording"));
        when(f.flows.closeRecordingScope(anyString(), anyString(), anyString())).thenThrow(new IllegalStateException("incomplete"));
        assertThrows(IllegalStateException.class, () -> direct.close(OWNER, started.id(), request.requestId(), saved.revision()));
        assertFalse(f.store.authorizationContent(OWNER, started.id()).getAsJsonObject("recording")
                .getAsJsonObject("direct").get("provenanceComplete").getAsBoolean());
        when(f.flows.workspaces(anyString())).thenReturn(List.of());
        var failed = f.store.get(OWNER, started.id());
        assertEquals("BROWSER_TARGET_RECORDING_RESTART_PROVENANCE_REQUIRED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> direct.restart(OWNER, failed.id(), new InspectionDirectRecording.Restart(UUID.randomUUID().toString(),
                        request.requestId(), failed.revision()))).getMessage());
        assertEquals(1, content(f.store.get(OWNER, started.id())).getAsJsonObject("recording").getAsJsonArray("steps").size());
        var unchanged = f.store.get(OWNER, started.id());
        var cleared = f.store.edit(OWNER, started.id(), new InspectionRecordingStore.Edit(unchanged.revision(), request.requestId(),
                "[]", "check", "direct-recording"));
        when(f.flows.closeScope(anyString(), anyString())).thenReturn(true);
        var restarted = direct.restart(OWNER, cleared.id(), new InspectionDirectRecording.Restart(UUID.randomUUID().toString(),
                request.requestId(), cleared.revision()));
        assertEquals("started", state(restarted));
        assertTrue(content(restarted).getAsJsonObject("recording").getAsJsonArray("steps").isEmpty());
    }

    @Test
    void startupDiagnosticsIdentifyOpenReadyAndTakeWithoutChangingFailureContract() {
        for (String phase : List.of("OPEN", "READY", "TAKE")) {
            var f = fixture();
            when(f.flows.closeScope(anyString(), anyString())).thenReturn(true);
            var rejected = mock(BrowserVisualResult.class);
            when(rejected.stage()).thenReturn("NAVIGATION");
            when(rejected.failureKind()).thenReturn("PAGE_LOAD_FAILED");
            if (phase.equals("TAKE")) {
                when(f.flows.workspace(anyString(), anyString(), anyString(), anyString(), any()))
                        .thenReturn(new BrowserWorkspaceReply("REMOTE_UNAVAILABLE", List.of()));
            } else {
                when(f.flows.executeRecording(anyString(), anyString(), anyString(), eq(phase.toLowerCase(java.util.Locale.ROOT)),
                        any(), any(), anyLong(), anyLong(), any())).thenReturn(rejected);
            }
            var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(InspectionDirectRecording.class);
            var capture = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
            capture.start();
            logger.addAppender(capture);
            try {
                var result = f.direct.start(OWNER, input(UUID.randomUUID().toString()));
                assertEquals("interrupted", state(result));
                assertEquals("DIRECT_RECORDING_START_FAILED", content(result).getAsJsonObject("recording").get("errorCode").getAsString());
                verify(f.flows).closeScope(anyString(), eq("direct-recording"));
                assertEquals(1, capture.list.size());
                var event = capture.list.getFirst();
                assertEquals("Direct recording startup rejected: phase=" + phase + ", workerStage="
                        + (phase.equals("TAKE") ? "NONE, resultCode=REMOTE_UNAVAILABLE" : "NAVIGATION, resultCode=PAGE_LOAD_FAILED")
                        + ", exceptionCode=DIRECT_RECORDING_START_FAILED", event.getFormattedMessage());
                org.junit.jupiter.api.Assertions.assertNull(event.getThrowableProxy());
                assertFalse(event.getFormattedMessage().contains(URL));
            } finally {
                logger.detachAppender(capture);
                capture.stop();
            }
        }
    }

    @Test
    void startupDiagnosticsRedactUnknownWorkerValuesAndExceptionText() {
        for (boolean throwsFailure : List.of(false, true)) {
            var f = fixture();
            var rejected = mock(BrowserVisualResult.class);
            when(rejected.stage()).thenReturn("secret-stage");
            when(rejected.failureKind()).thenReturn("secret-result");
            var call = when(f.flows.executeRecording(anyString(), anyString(), anyString(), eq("open"),
                    any(), any(), anyLong(), anyLong(), any()));
            if (throwsFailure) call.thenThrow(new IllegalStateException("secret-token-target"));
            else call.thenReturn(rejected);
            // Failed cleanup must retain the original cleanup-pending behavior.
            when(f.flows.closeScope(anyString(), anyString())).thenReturn(false);
            var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(InspectionDirectRecording.class);
            var capture = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
            capture.start();
            logger.addAppender(capture);
            try {
                var result = f.direct.start(OWNER, input(UUID.randomUUID().toString()));
                assertEquals("DIRECT_RECORDING_CLEANUP_PENDING", content(result).getAsJsonObject("recording").get("errorCode").getAsString());
                assertEquals(1, capture.list.size());
                var event = capture.list.getFirst();
                assertEquals("Direct recording startup rejected: phase=OPEN, workerStage="
                        + (throwsFailure ? "NONE, resultCode=NONE, exceptionCode=OTHER"
                        : "OTHER, resultCode=OTHER, exceptionCode=DIRECT_RECORDING_START_FAILED"), event.getFormattedMessage());
                org.junit.jupiter.api.Assertions.assertNull(event.getThrowableProxy());
                assertFalse(event.getFormattedMessage().contains("secret"));
            } finally {
                logger.detachAppender(capture);
                capture.stop();
            }
        }
    }

    private static InspectionDirectRecording.Start input(String request) {
        return new InspectionDirectRecording.Start(request, URL, CommonConstants.MAIN_COLLECTOR_NODE, CONTENT);
    }

    private static com.google.gson.JsonObject content(InspectionRecordingStore.View value) {
        return JsonParser.parseString(value.editorJson()).getAsJsonObject();
    }

    private static String state(InspectionRecordingStore.View value) {
        return content(value).getAsJsonObject("recording").getAsJsonObject("direct").get("state").getAsString();
    }

    private static Fixture fixture() {
        var checkpoints = InspectionRecordingCheckpointTest.store(InspectionRecordingCheckpointTest.source());
        var store = new InspectionRecordingStore(checkpoints);
        var flows = mock(InspectionBrowserFlows.class);
        var opened = mock(BrowserVisualResult.class);
        when(opened.passed()).thenReturn(true);
        when(flows.executeRecording(anyString(), anyString(), anyString(), anyString(), any(), any(), anyLong(), anyLong(), any()))
                .thenReturn(opened);
        when(flows.workspace(anyString(), anyString(), anyString(), anyString(), any()))
                .thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var runtime = new InspectionRecordingRuntime(store, flows);
        var direct = new InspectionDirectRecording(checkpoints, store, runtime, flows, gateway);
        return new Fixture(checkpoints, store, flows, gateway, runtime, direct);
    }

    private record Fixture(InspectionEditorCheckpointStore checkpoints, InspectionRecordingStore store,
                           InspectionBrowserFlows flows, BrowserInspectionRuntimeGateway gateway,
                           InspectionRecordingRuntime runtime,
                           InspectionDirectRecording direct) { }
}
