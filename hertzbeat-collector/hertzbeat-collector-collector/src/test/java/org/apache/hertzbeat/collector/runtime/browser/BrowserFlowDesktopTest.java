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

package org.apache.hertzbeat.collector.runtime.browser;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.json.JsonMapper;

class BrowserFlowDesktopTest {
    private static final String TOKEN = "synthetic-private-neko-token-123456";
    private static final String SESSION = "workspace-test-123";
    @TempDir Path directory;

    @Test
    void keepsTheUpstreamPrivateAndInjectsBearerAtTheFinalHttpAndWebsocketBoundaries() throws Exception {
        try (var process = open(descriptor(), false)) {
            var reply = process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            assertNull(reply.desktop());
            var view = process.desktopView("/same-origin-desktop");
            assertEquals("/same-origin-desktop", view.serverUrl());
            assertEquals(SESSION, view.sessionId());
            for (String serialized : List.of(new Gson().toJson(reply.withDesktop(view)),
                    JsonMapper.builder().build().writeValueAsString(reply.withDesktop(view)), view.toString())) {
                assertFalse(serialized.contains(TOKEN));
                assertFalse(serialized.contains("127.0.0.1"));
                assertFalse(serialized.contains("mediaPort"));
            }
            var field = BrowserFlowProcess.class.getDeclaredField("desktop");
            field.setAccessible(true);
            assertEquals("BrowserDesktopDescriptor[redacted]", field.get(process).toString());
            assertTrue(java.lang.reflect.Modifier.isTransient(field.getModifiers()));
            assertFalse(process.desktopPayloadSafe(SESSION, TOKEN.getBytes(StandardCharsets.UTF_8)));

            var client = mock(HttpClient.class);
            when(client.followRedirects()).thenReturn(HttpClient.Redirect.NEVER);
            var response = mock(HttpResponse.class);
            when(client.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);
            assertEquals(response, process.desktopRead(SESSION, "/api/whoami", client));
            var request = ArgumentCaptor.forClass(HttpRequest.class);
            verify(client).send(request.capture(), any(HttpResponse.BodyHandler.class));
            assertEquals(URI.create("http://127.0.0.1:32123/api/whoami"), request.getValue().uri());
            assertEquals("Bearer " + TOKEN, request.getValue().headers().firstValue("Authorization").orElseThrow());
            assertThrows(IllegalArgumentException.class, () -> process.desktopRead(SESSION, "/api/login", client));
            assertThrows(IllegalArgumentException.class, () -> process.desktopRead(SESSION, "/api/whoami?token=foreign", client));

            var builder = mock(WebSocket.Builder.class, org.mockito.Mockito.RETURNS_SELF);
            var socket = mock(WebSocket.class);
            var listener = mock(WebSocket.Listener.class);
            when(client.newWebSocketBuilder()).thenReturn(builder);
            when(builder.buildAsync(any(URI.class), any(WebSocket.Listener.class))).thenReturn(CompletableFuture.completedFuture(socket));
            assertEquals(socket, process.desktopConnect(SESSION, client, listener).join());
            verify(builder).header("Authorization", "Bearer " + TOKEN);
            verify(builder).buildAsync(URI.create("ws://127.0.0.1:32123/api/ws"), listener);
            long renewed = process.desktopKeepalive(SESSION);
            assertTrue(renewed > reply.leaseExpiresAt());
            process.workspace(new BrowserWorkspaceCommand("release", "release", null));
            verify(socket).abort();
            assertNull(process.desktopView("/same-origin-desktop"));
            assertFalse(process.desktopAvailable(SESSION));
            assertThrows(IllegalArgumentException.class, () -> process.desktopRead(SESSION, "/api/whoami", client));
        }
    }

    @Test
    void rejectsNonLoopbackUpstreamsMalformedNumbersAndUnexpectedPrivateFieldsBeforePublishingPublicView() throws Exception {
        for (String url : List.of("http://example.test:32123", "http://localhost:32123", "http://127.0.0.1.example.test:32123",
                "http://127.1:32123", "http://0.0.0.0:32123", "https://127.0.0.1:32123", "http://127.0.0.1:32123/",
                "http://127.0.0.1:32123?token=secret", "http://user@127.0.0.1:32123", "http://127.0.0.1:65536")) {
            var invalid = descriptor();
            invalid.addProperty("serverUrl", url);
            rejected(invalid);
        }
        for (String patch : List.of("{\"width\":\"1280\"}", "{\"height\":0}", "{\"width\":1280.5}", "{\"mediaPort\":65536}",
                "{\"token\":\"bad\\r\\nheader-token-1234\"}", "{\"sessionId\":\"../foreign\"}", "{\"provider\":\"foreign\"}", "{\"extra\":true}")) {
            var invalid = descriptor();
            JsonParser.parseString(patch).getAsJsonObject().entrySet().forEach(entry -> invalid.add(entry.getKey(), entry.getValue()));
            rejected(invalid);
        }
    }

    @Test
    void keepaliveCannotExtendOriginalExecutionDeadline() throws Exception {
        try (var process = open(descriptor(), true)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            assertThrows(IllegalArgumentException.class, () -> process.desktopKeepalive(SESSION));
            assertFalse(process.available());
            assertTrue(process.cleaned());
        }
    }

    @Test
    void recordingAndStoppingKeepTheExistingDesktopAndReturnRecordedStepsThroughThePrivateWorkerProtocol() throws Exception {
        try (var process = open(descriptor(), false)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            var initial = process.desktopView("/same-origin-desktop");
            assertNull(process.workspace(new BrowserWorkspaceCommand("record", "record", null)).error());
            assertTrue(process.available());
            assertEquals(initial, process.desktopView("/same-origin-desktop"));
            var stopped = process.workspace(new BrowserWorkspaceCommand("stop", "stop", null));
            assertNull(stopped.error());
            assertEquals(1, stopped.steps().size());
            assertEquals("Next", stopped.steps().getFirst().target());
            assertEquals("button", stopped.steps().getFirst().locator().role());
            assertTrue(process.available());
            assertEquals(initial, process.desktopView("/same-origin-desktop"));
            assertNull(process.workspace(new BrowserWorkspaceCommand("frame", "frame", null)).error());
            assertTrue(process.desktopAvailable(SESSION));
            process.workspace(new BrowserWorkspaceCommand("release", "release", null));
            assertFalse(process.desktopAvailable(SESSION));
        }
    }

    @Test
    void recordingCannotCreateOrRotateDesktopLease() throws Exception {
        try (var unheld = open(descriptor(), false)) {
            assertThrows(IllegalArgumentException.class,
                    () -> unheld.workspace(new BrowserWorkspaceCommand("record", "record", null)));
            assertFalse(unheld.available());
        }
        try (var rotated = open(descriptor(), false, true)) {
            rotated.workspace(new BrowserWorkspaceCommand("take", "take", null));
            assertThrows(IllegalArgumentException.class,
                    () -> rotated.workspace(new BrowserWorkspaceCommand("record", "record", null)));
            assertFalse(rotated.available());
        }
    }

    @Test
    void authorizationRevocationOnlyClosesTheMatchingDesktopGeneration() throws Exception {
        try (var process = open(descriptor(), false)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            assertFalse(process.revokeDesktop("foreign-generation"));
            assertTrue(process.desktopAvailable(SESSION));
            assertTrue(process.revokeDesktop(SESSION));
            assertFalse(process.available());
            assertTrue(process.cleaned());
        }
    }

    @Test
    void letsTheDesktopHandshakeDeliverEventsOutsideTheWorkspaceMonitor() throws Exception {
        try (var process = open(descriptor(), false)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            var client = mock(HttpClient.class);
            var builder = mock(WebSocket.Builder.class, org.mockito.Mockito.RETURNS_SELF);
            var socket = mock(WebSocket.class);
            when(client.newWebSocketBuilder()).thenReturn(builder);
            when(builder.buildAsync(any(URI.class), any(WebSocket.Listener.class))).thenAnswer(call -> {
                assertFalse(Thread.holdsLock(process), "The HTTP client may deliver listener callbacks inline");
                assertTrue(process.desktopConnected());
                return CompletableFuture.completedFuture(socket);
            });
            assertEquals(socket, process.desktopConnect(SESSION, client, mock(WebSocket.Listener.class)).join());
            process.desktopDisconnected(socket);
            assertFalse(process.desktopConnected());
        }
    }

    @Test
    void claimTransferWaitsForEveryConnectedOrConnectingViewerThenRevokesOnlyItsOldGeneration() throws Exception {
        try (var process = open(descriptor(), false)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            var client = mock(HttpClient.class);
            var builder = mock(WebSocket.Builder.class, org.mockito.Mockito.RETURNS_SELF);
            var opening = new CompletableFuture<WebSocket>();
            when(client.newWebSocketBuilder()).thenReturn(builder);
            when(builder.buildAsync(any(URI.class), any(WebSocket.Listener.class))).thenReturn(opening);
            var connection = process.desktopConnect(SESSION, client, mock(WebSocket.Listener.class));
            assertTrue(process.desktopConnected());
            assertEquals("WORKSPACE_VIEWER_CONNECTED", process.transferWorkspaceIfDesktopIdle(false).error());
            assertTrue(process.desktopAvailable(SESSION));
            var socket = mock(WebSocket.class);
            opening.complete(socket);
            assertEquals(socket, connection.join());
            assertTrue(process.desktopConnected());
            assertEquals("WORKSPACE_VIEWER_CONNECTED", process.transferWorkspaceIfDesktopIdle(false).error());
            process.desktopDisconnected(socket);
            assertFalse(process.desktopConnected());
            assertNull(process.transferWorkspaceIfDesktopIdle(false).error());
            assertFalse(process.desktopAvailable(SESSION));
            assertTrue(process.available());
            process.workspace(new BrowserWorkspaceCommand("retake", "take", null));
            assertEquals("replacement-session", process.desktopView("/same-origin-desktop").sessionId());
            assertFalse(process.desktopAvailable(SESSION));
            assertNull(process.transferWorkspaceIfDesktopIdle(false).error());
            assertNull(process.transferWorkspaceIfDesktopIdle(false).error());
        }
    }

    @Test
    void failedOrRevokedHandshakesCannotBlockOrRejoinTheReplacementDesktop() throws Exception {
        try (var process = open(descriptor(), false)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            var client = mock(HttpClient.class);
            var builder = mock(WebSocket.Builder.class, org.mockito.Mockito.RETURNS_SELF);
            when(client.newWebSocketBuilder()).thenReturn(builder);
            var failed = new CompletableFuture<WebSocket>();
            when(builder.buildAsync(any(URI.class), any(WebSocket.Listener.class))).thenReturn(failed);
            var failure = process.desktopConnect(SESSION, client, mock(WebSocket.Listener.class));
            failed.completeExceptionally(new IllegalStateException("synthetic connection failure"));
            assertThrows(java.util.concurrent.CompletionException.class, failure::join);
            assertFalse(process.desktopConnected());
            var pending = new CompletableFuture<WebSocket>();
            when(builder.buildAsync(any(URI.class), any(WebSocket.Listener.class))).thenReturn(pending);
            var previous = process.desktopConnect(SESSION, client, mock(WebSocket.Listener.class));
            process.workspace(new BrowserWorkspaceCommand("release", "release", null));
            process.workspace(new BrowserWorkspaceCommand("retake", "take", null));
            var oldSocket = mock(WebSocket.class);
            pending.complete(oldSocket);
            assertThrows(java.util.concurrent.CompletionException.class, previous::join);
            verify(oldSocket).abort();
            assertFalse(process.desktopConnected());
            assertEquals("replacement-session", process.desktopView("/same-origin-desktop").sessionId());
        }
    }

    @Test
    void transferPreservesTheConfirmedRecordingAndHumanHoldWhileRotatingTheDesktopGeneration() throws Exception {
        try (var process = open(descriptor(), false)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            process.workspace(new BrowserWorkspaceCommand("record", "record", null));
            var transferred = process.transferWorkspaceIfDesktopIdle(true);
            assertNull(transferred.error());
            assertEquals(1, transferred.steps().size());
            assertEquals("Next", transferred.steps().getFirst().target());
            assertEquals("replacement-session", process.desktopView("/same-origin-desktop").sessionId());
            assertFalse(process.desktopAvailable(SESSION));
            var task = JsonParser.parseString("{\"url\":\"http://127.0.0.1/\",\"phase\":\"ready\",\"steps\":[]}").getAsJsonObject();
            var waiting = new java.util.concurrent.FutureTask<>(() -> process.execute(task, null, null, null, 4000, () -> false));
            Thread.startVirtualThread(waiting);
            assertThrows(java.util.concurrent.TimeoutException.class, () -> waiting.get(100, java.util.concurrent.TimeUnit.MILLISECONDS));
            process.workspace(new BrowserWorkspaceCommand("release-new", "release", null));
            assertEquals(1, waiting.get(2, java.util.concurrent.TimeUnit.SECONDS).durationMs());
        }
    }

    @Test
    void failedRotationRetainsConfirmedStepsAndClosesTheScopeInsteadOfResumingExecution() throws Exception {
        try (var process = open(descriptor(), false, false, "take")) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            process.workspace(new BrowserWorkspaceCommand("record", "record", null));
            var transferred = process.transferWorkspaceIfDesktopIdle(true);
            assertEquals("WORKSPACE_ACTION_UNCONFIRMED", transferred.error());
            assertEquals(1, transferred.steps().size());
            assertFalse(process.available());
            assertTrue(process.cleaned());
        }
    }

    @Test
    void failedCleanupCannotDiscardTheRecordingCheckpointAlreadyConfirmedBeforeRotation() throws Exception {
        try (var process = open(descriptor(), false, false, "take")) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            process.workspace(new BrowserWorkspaceCommand("record", "record", null));
            try (var termination = org.mockito.Mockito.mockStatic(BrowserRuntimeRunner.class)) {
                termination.when(() -> BrowserRuntimeRunner.terminateTree(any(Process.class), any(BrowserRuntimeRunner.ProcessCleanup.class)))
                        .thenThrow(new SecurityException("synthetic cleanup refusal"));
                var transferred = process.transferWorkspaceIfDesktopIdle(true);
                assertEquals("WORKSPACE_ACTION_UNCONFIRMED", transferred.error());
                assertEquals(1, transferred.steps().size());
                assertFalse(process.available());
                assertFalse(process.cleaned());
            } finally { process.retryCleanup(); }
            assertTrue(process.cleaned());
        }
    }

    @Test
    void rejectedRecordingCheckpointLeavesTheExistingGenerationAndHumanHoldAvailable() throws Exception {
        try (var process = open(descriptor(), false, false, "stop")) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            process.workspace(new BrowserWorkspaceCommand("record", "record", null));
            var transferred = process.transferWorkspaceIfDesktopIdle(true);
            assertEquals("WORKSPACE_RECORDING_INCOMPLETE", transferred.error());
            assertTrue(transferred.steps().isEmpty());
            assertTrue(process.available());
            assertTrue(process.desktopAvailable(SESSION));
        }
    }

    @Test
    void recordingFailuresPreserveOnlyTheExactLiveDesktopAndNeverIncludeAnUnconfirmedStepBatch() throws Exception {
        for (String action : List.of("record", "stop", "frame")) {
            for (String code : List.of("WORKSPACE_RECORDING_UNSUPPORTED", "WORKSPACE_RECORDING_LOGIN_REQUIRED",
                    "WORKSPACE_RECORDING_INCOMPLETE", "WORKSPACE_RECORDING_LIMIT", "PAGE_LOAD_FAILED")) {
                var patch = recordingPatch(action, code);
                patch.getAsJsonObject("reply").add("error", com.google.gson.JsonNull.INSTANCE);
                try (var process = open(descriptor(), false, false, "", patch)) {
                    process.workspace(new BrowserWorkspaceCommand("take", "take", null));
                    var previous = process.desktopView("/same-origin-desktop");
                    var reply = process.workspace(new BrowserWorkspaceCommand("diagnostic", action, null));
                    assertNull(reply.error());
                    assertEquals(code, reply.recordingError());
                    assertTrue(reply.steps().isEmpty());
                    assertTrue(process.available());
                    assertEquals(previous, process.desktopView("/same-origin-desktop"));
                    String serialized = new Gson().toJson(reply.withDesktop(previous));
                    assertFalse(serialized.contains(TOKEN));
                    assertFalse(serialized.contains("127.0.0.1"));
                    process.workspace(new BrowserWorkspaceCommand("release", "release", null));
                    assertTrue(process.available());
                    assertFalse(process.desktopAvailable(SESSION));
                }
            }
        }
    }

    @Test
    void malformedContinuityCannotCreateRenewOrRotateDesktopAuthority() throws Exception {
        var invalid = new java.util.ArrayList<JsonObject>();
        for (String override : List.of("{\"recordingError\":\"WORKSPACE_RECORDING_UNKNOWN\"}",
                "{\"error\":\"WORKSPACE_RECORDING_UNSUPPORTED\"}", "{\"error\":\"\"}",
                "{\"steps\":[{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"role\",\"role\":\"button\",\"name\":\"Next\"}}]}",
                "{\"steps\":\"[]\"}", "{\"desktop\":null}",
                "{\"authentication\":{\"state\":\"pending\",\"fields\":[],\"canSubmit\":false}}")) {
            var patch = recordingPatch("frame", "WORKSPACE_RECORDING_UNSUPPORTED");
            JsonParser.parseString(override).getAsJsonObject().entrySet().forEach(entry -> patch.getAsJsonObject("reply")
                    .add(entry.getKey(), entry.getValue()));
            invalid.add(patch);
        }
        for (String omitted : List.of("steps", "desktop")) {
            var patch = recordingPatch("frame", "WORKSPACE_RECORDING_UNSUPPORTED");
            patch.add("omit", new Gson().toJsonTree(List.of(omitted)));
            invalid.add(patch);
        }
        for (String field : List.of("sessionId", "token", "serverUrl", "width")) {
            var patch = recordingPatch("frame", "WORKSPACE_RECORDING_UNSUPPORTED");
            var changed = descriptor();
            switch (field) {
                case "sessionId" -> changed.addProperty(field, "foreign-generation");
                case "token" -> changed.addProperty(field, "synthetic-foreign-neko-token-123456");
                case "serverUrl" -> changed.addProperty(field, "http://127.0.0.1:32124");
                default -> changed.addProperty(field, 1279);
            }
            patch.getAsJsonObject("reply").add("desktop", changed);
            invalid.add(patch);
        }
        int caseIndex = 0;
        for (var patch : invalid) {
            try (var process = open(descriptor(), false, false, "", patch)) {
                process.workspace(new BrowserWorkspaceCommand("take", "take", null));
                assertThrows(IllegalArgumentException.class, () -> process.workspace(new BrowserWorkspaceCommand("diagnostic", "frame", null)),
                        "Invalid continuity case " + caseIndex++);
                assertFalse(process.available());
                assertTrue(process.cleaned());
            }
        }
        for (boolean previouslyHeld : List.of(false, true)) {
            var patch = recordingPatch("frame", "WORKSPACE_RECORDING_UNSUPPORTED");
            try (var process = open(descriptor(), false, false, "", patch)) {
                if (previouslyHeld) {
                    process.workspace(new BrowserWorkspaceCommand("take", "take", null));
                    var expiry = BrowserFlowProcess.class.getDeclaredField("desktopExpiresAt");
                    expiry.setAccessible(true);
                    expiry.setLong(process, System.currentTimeMillis() - 1);
                }
                assertThrows(IllegalArgumentException.class, () -> process.workspace(new BrowserWorkspaceCommand("diagnostic", "frame", null)));
                assertFalse(process.available());
            }
        }
    }

    @Test
    void busyFrameCheckpointsRemainTransientWithoutBeingAcceptedAsRecordingStartContinuity() throws Exception {
        var patch = recordingPatch("frame", "WORKSPACE_BUSY");
        patch.add("omit", new Gson().toJsonTree(List.of("desktop")));
        try (var process = open(descriptor(), false, false, "", patch)) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            var reply = process.workspace(new BrowserWorkspaceCommand("busy", "frame", null));
            assertEquals("WORKSPACE_BUSY", reply.recordingError());
            assertTrue(process.desktopAvailable(SESSION));
        }
        try (var process = open(descriptor(), false, false, "", recordingPatch("record", "WORKSPACE_BUSY"))) {
            process.workspace(new BrowserWorkspaceCommand("take", "take", null));
            assertThrows(IllegalArgumentException.class, () -> process.workspace(new BrowserWorkspaceCommand("invalid-busy", "record", null)));
            assertFalse(process.available());
        }
    }

    @Test
    void legacyScreenshotDiagnosticsCannotReplaceAnyPreviouslyGrantedNekoAuthority() throws Exception {
        for (String code : List.of("WORKSPACE_RECORDING_UNSUPPORTED", "WORKSPACE_RECORDING_LOGIN_REQUIRED",
                "WORKSPACE_RECORDING_INCOMPLETE", "WORKSPACE_RECORDING_LIMIT", "PAGE_LOAD_FAILED")) {
            var patch = recordingPatch("frame", code);
            patch.add("omit", new Gson().toJsonTree(List.of("desktop")));
            patch.getAsJsonObject("reply").add("frame", JsonParser.parseString("""
                    {"id":"screenshot-frame","image":"AA==","width":1280,"height":720,"buttons":[],"inputs":[]}
                    """));
            try (var process = open(null, false, false, "", patch)) {
                process.workspace(new BrowserWorkspaceCommand("take", "take", null));
                var reply = process.workspace(new BrowserWorkspaceCommand("legacy-frame", "frame", null));
                assertEquals(code, reply.recordingError());
                assertTrue(reply.steps().isEmpty());
                assertEquals("screenshot-frame", reply.frame().id());
                assertNull(process.desktopView("/same-origin-desktop"));
                assertTrue(process.available());
            }
            try (var process = open(descriptor(), false, false, "", patch)) {
                process.workspace(new BrowserWorkspaceCommand("take", "take", null));
                var clear = BrowserFlowProcess.class.getDeclaredMethod("clearDesktop");
                clear.setAccessible(true);
                clear.invoke(process);
                assertThrows(IllegalArgumentException.class,
                        () -> process.workspace(new BrowserWorkspaceCommand("no-downgrade", "frame", null)));
                assertFalse(process.available());
            }
        }
    }

    private static JsonObject recordingPatch(String action, String code) {
        var patch = new JsonObject();
        patch.addProperty("action", action);
        var reply = new JsonObject();
        reply.addProperty("recordingError", code);
        reply.add("steps", new com.google.gson.JsonArray());
        patch.add("reply", reply);
        return patch;
    }

    private void rejected(JsonObject invalid) throws Exception {
        try (var process = open(invalid, false)) {
            assertThrows(IllegalArgumentException.class, () -> process.workspace(new BrowserWorkspaceCommand("take", "take", null)));
            assertNull(process.desktopView("/same-origin-desktop"));
            assertTrue(process.cleaned());
        }
    }

    private BrowserFlowProcess open(JsonObject desktop, boolean invalidKeepalive) throws Exception {
        return open(desktop, invalidKeepalive, false);
    }

    private BrowserFlowProcess open(JsonObject desktop, boolean invalidKeepalive, boolean rotateRecordingDesktop) throws Exception {
        return open(desktop, invalidKeepalive, rotateRecordingDesktop, "");
    }

    private BrowserFlowProcess open(JsonObject desktop, boolean invalidKeepalive, boolean rotateRecordingDesktop, String failedAction) throws Exception {
        return open(desktop, invalidKeepalive, rotateRecordingDesktop, failedAction, null);
    }

    private BrowserFlowProcess open(JsonObject desktop, boolean invalidKeepalive, boolean rotateRecordingDesktop, String failedAction, JsonObject patch) throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import { createInterface } from 'node:readline';
                const desktop = %s;
                const failedAction = %s;
                const patch = %s;
                let released = false;
                for await (const line of createInterface({ input: process.stdin })) {
                  const c = JSON.parse(line);
                  if (c.type === 'keepalive') {
                    process.stdout.write(JSON.stringify({kind:'keepalive',id:c.id,leaseExpiresAt:%s})+'\\n');
                  } else if (c.type === 'execute') {
                    const r = c.request;
                    process.stdout.write(JSON.stringify({kind:'result',id:c.id,result:{protocolVersion:2,runId:r.runId,
                      taskId:'1',configRevision:r.configRevision,status:'PASSED',durationMs:1,
                      cleanupStatus:'RETAINED',stage:'COMPLETE',steps:[]}})+'\\n');
                  } else {
                    if (c.action === failedAction && (c.action !== 'take' || released)) {
                      process.stdout.write(JSON.stringify({kind:'workspace',id:c.id,error:'WORKSPACE_RECORDING_INCOMPLETE'})+'\\n');
                      continue;
                    }
                    const currentDesktop = desktop && released ? {...desktop,sessionId:'replacement-session'} : desktop;
                    if (c.action === 'release') released = true;
                    const reply = {kind:'workspace',id:c.id,leaseExpiresAt:Math.min(c.deadline,Date.now()+30000),
                      ...(desktop && ['take','frame','record','stop'].includes(c.action)?{desktop:
                        %s && c.action==='record'?{...currentDesktop,sessionId:'unexpected-replacement'}:currentDesktop}:{}),
                      ...(c.action==='stop'?{steps:[{type:'tap',target:'Next',locator:{kind:'role',name:'Next',role:'button'}}]}:{})};
                    if (patch?.action === c.action) {
                      Object.assign(reply, patch.reply);
                      for (const key of patch.omit ?? []) delete reply[key];
                    }
                    process.stdout.write(JSON.stringify(reply)+'\\n');
                  }
                }
                """.formatted(desktop, new Gson().toJson(failedAction), patch,
                invalidKeepalive ? "c.deadline+1" : "Math.min(c.deadline,Date.now()+60000)", rotateRecordingDesktop));
        var properties = new BrowserRuntimeProperties();
        properties.setWorkspaceTransport(desktop == null ? "screenshot" : "neko");
        properties.setEnabled(true);
        properties.setAdapter("deterministic-test");
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        return new BrowserRuntimeRunner(properties).openFlow("http://127.0.0.1/", System.currentTimeMillis() + 90_000);
    }

    private static JsonObject descriptor() {
        return JsonParser.parseString("""
                {"provider":"neko","serverUrl":"http://127.0.0.1:32123","token":"%s","sessionId":"%s",
                "width":1280,"height":720,"mediaPort":32124}
                """.formatted(TOKEN, SESSION)).getAsJsonObject();
    }
}
