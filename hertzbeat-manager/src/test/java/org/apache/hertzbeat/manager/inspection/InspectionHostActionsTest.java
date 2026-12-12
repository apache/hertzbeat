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
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.never;
import static org.mockito.ArgumentMatchers.any;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.manager.controller.BrowserInspectionArtifactStorage;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

class InspectionHostActionsTest {
    @Test void browserReplayPreservesAllRecordedActionsAndExpandsBothFrameChains() throws Exception {
        var workflows = mock(InspectionWorkflowStore.class);
        var receipts = mock(InspectionActionStore.class);
        var flows = mock(InspectionBrowserFlows.class);
        String id = UUID.randomUUID().toString();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "workflow", "workflow@1", "RUNNING",
                "{}", "{}", 120000, "{}", null, false, false, System.currentTimeMillis(), System.currentTimeMillis(), null));
        when(receipts.claim(any(), any(), any(), any(), any())).thenReturn(true);
        when(flows.execute(any(), any(), any(), any(), any(), any(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), any()))
                .thenReturn(new BrowserVisualResult(id, true, null, 1, false, "REAL_BROWSER", "COMPLETE", java.util.List.of(),
                        "NOT_STARTED", "MISSING", "COMPLETE", "none", null, 0, 0));
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var models = mock(ModelProfileService.class);
        var host = new InspectionHostActions(workflows, receipts, models,
                mock(BrowserInspectionArtifactStorage.class), language, mock(InspectionReadCheck.class),
                mock(InspectionMailDelivery.class), mock(InspectionReportService.class), false);
        host.setFlows(flows);
        String steps = """
                [{"type":"input","target":"Search","value":"ordinary text","locator":{"kind":"label","name":"Search"}},
                {"type":"tap","target":"Next","navigation":"/next","locator":{"kind":"role","name":"Next","role":"link"}},
                {"type":"select","target":"Region","value":"{{vars.region}}","locator":{"kind":"role","name":"Region","role":"combobox",
                 "frames":[{"kind":"title","name":"{{vars.frame}}"}]}},
                {"type":"check","target":"Enabled","checked":false,"locator":{"kind":"role","name":"Enabled","role":"radio"}},
                {"type":"scroll","target":"Page","x":0,"y":800,"locator":{"kind":"page","name":"Page"}},
                {"type":"key","target":"Search","key":"Enter","navigation":"/results","locator":{"kind":"id","name":"Search"}},
                {"type":"drag","target":"Slider","dx":24,"dy":-2,"locator":{"kind":"testId","name":"Slider"}},
                {"type":"dragdrop","target":"Source","locator":{"kind":"id","name":"Source","frames":[{"kind":"id","name":"{{vars.board}}"}]},
                 "destination":{"kind":"label","name":"{{vars.drop}}","frames":[{"kind":"testId","name":"{{vars.board}}"}]}},
                {"type":"navigate","target":"/finish"}]
                """;
        var request = JsonParser.parseString("""
                {"runId":"%s","nodeRunId":"check-run","nodeId":"check","action":"browserCheck",
                "executionScopeId":"scope","workflowRef":"workflow@1","parameters":{"url":"http://127.0.0.1/"},
                "inputs":{"region":"west","frame":"Preferences","board":"Board","drop":"Destination"}}
                """.formatted(id)).getAsJsonObject();
        request.getAsJsonObject("parameters").add("steps", JsonParser.parseString(steps));
        var result = host.execute(request, () -> false);
        org.junit.jupiter.api.Assertions.assertTrue(result.success(), result.errorCode());
        var expanded = org.mockito.ArgumentCaptor.forClass(JsonObject.class);
        verify(flows).execute(any(), any(), any(), any(), expanded.capture(), any(), org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.anyLong(), any());
        assertEquals(JsonParser.parseString(steps.replace("{{vars.region}}", "west").replace("{{vars.frame}}", "Preferences")
                .replace("{{vars.board}}", "Board").replace("{{vars.drop}}", "Destination")), expanded.getValue().get("steps"));
        org.mockito.Mockito.verifyNoInteractions(models);
        var evidence = org.mockito.ArgumentCaptor.forClass(JsonObject.class);
        verify(receipts).finish(any(), any(), org.mockito.ArgumentMatchers.eq("COMPLETED"), evidence.capture());
        assertEquals("default", evidence.getValue().get("replayProfile").getAsString());
        request.getAsJsonObject("parameters").addProperty("replayProfile", "authorized-site-v1");
        assertTrue(host.execute(request, () -> false).success());
        verify(receipts, org.mockito.Mockito.times(2)).finish(any(), any(), org.mockito.ArgumentMatchers.eq("COMPLETED"), evidence.capture());
        assertEquals("authorized-site-v1", evidence.getValue().get("replayProfile").getAsString());
        request.getAsJsonObject("parameters").getAsJsonArray("steps").add(JsonParser.parseString(
                "{\"type\":\"assert\",\"target\":\"AI must not be inferred\"}"));
        var rejected = host.execute(request, () -> false);
        assertFalse(rejected.success());
        assertEquals("MODEL_PROFILE_REQUIRED", rejected.errorCode());
    }

    @Test void testDeliveryIsExplicitAndNeverFallsBackToRealMail() throws Exception {
        var workflows = mock(InspectionWorkflowStore.class);
        var receipts = mock(InspectionActionStore.class);
        String id = UUID.randomUUID().toString();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "workflow", "workflow@1", "RUNNING",
                "{}", "{}", 30000, "{}", null, false, false, System.currentTimeMillis(), System.currentTimeMillis(), null));
        when(receipts.claim(any(), any(), any(), any(), any())).thenReturn(true);
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var host = new InspectionHostActions(workflows, receipts, mock(ModelProfileService.class),
                mock(BrowserInspectionArtifactStorage.class), language, mock(InspectionReadCheck.class), mock(InspectionMailDelivery.class), mock(InspectionReportService.class), false);
        JsonObject request = new JsonObject();
        request.addProperty("runId", id);
        request.addProperty("nodeRunId", "mail-run");
        request.addProperty("nodeId", "mail");
        request.addProperty("action", "mail");
        JsonObject parameters = new JsonObject();
        parameters.addProperty("delivery", "test");
        request.add("parameters", parameters);
        request.add("inputs", new JsonObject());
        var result = host.execute(request, () -> false);
        assertFalse(result.success());
        assertEquals("REAL_MAIL_DELIVERY_NOT_ENABLED", result.errorCode());
        verify(receipts, never()).write(any(), any(), any());
    }

    @Test void readCheckPreservesUnavailableStateWithoutResolvingAnyModel() throws Exception {
        var workflows = mock(InspectionWorkflowStore.class);
        var receipts = mock(InspectionActionStore.class);
        var models = mock(ModelProfileService.class);
        var readCheck = mock(InspectionReadCheck.class);
        String id = UUID.randomUUID().toString();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "workflow", "workflow@1", "RUNNING",
                "{}", "{}", 30000, "{}", null, false, false, System.currentTimeMillis(), System.currentTimeMillis(), null));
        when(receipts.claim(any(), any(), any(), any(), any())).thenReturn(true);
        var unavailable = com.google.gson.JsonParser.parseString("{\"passed\":false,\"state\":\"UNAVAILABLE\"}").getAsJsonObject();
        when(readCheck.execute(any(), org.mockito.ArgumentMatchers.anyLong())).thenReturn(unavailable);
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var host = new InspectionHostActions(workflows, receipts, models,
                mock(BrowserInspectionArtifactStorage.class), language, readCheck, mock(InspectionMailDelivery.class), mock(InspectionReportService.class), false);
        var request = com.google.gson.JsonParser.parseString("""
                {"runId":"%s","nodeRunId":"read-run","nodeId":"read","action":"readCheck","parameters":{},"inputs":{}}
                """.formatted(id)).getAsJsonObject();
        var result = host.execute(request, () -> false);
        org.junit.jupiter.api.Assertions.assertTrue(result.success());
        assertEquals("UNAVAILABLE", result.outputs().get("state").getAsString());
        assertFalse(result.outputs().get("passed").getAsBoolean());
        org.mockito.Mockito.verifyNoInteractions(models);
    }

    @Test void languageChecksBothExpandedPromptAndAutomaticallyAttachedInputsBeforeDispatch() throws Exception {
        var workflows = mock(InspectionWorkflowStore.class);
        var receipts = mock(InspectionActionStore.class);
        String id = UUID.randomUUID().toString();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "workflow", "workflow@1", "RUNNING",
                "{}", "{}", 30000, "{}", null, false, false, System.currentTimeMillis(), System.currentTimeMillis(), null));
        when(receipts.claim(any(), any(), any(), any(), any())).thenReturn(true);
        var sent = new java.util.ArrayList<String>();
        InspectionLanguageAction adapter = (revision, prompt, cancelled) -> {
            sent.add(prompt);
            return "Summary";
        };
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        when(language.getIfAvailable()).thenReturn(adapter);
        var host = new InspectionHostActions(workflows, receipts, mock(ModelProfileService.class), mock(BrowserInspectionArtifactStorage.class),
                language, mock(InspectionReadCheck.class), mock(InspectionMailDelivery.class), mock(InspectionReportService.class), false);
        var request = JsonParser.parseString("""
                {"runId":"%s","nodeRunId":"summarize","nodeId":"language","action":"language","modelProfile":"profile@1",
                 "parameters":{"prompt":"Summarize"},"inputs":{"text":"{\\"pwd\\":\\"private-example\\"}"}}
                """.formatted(id)).getAsJsonObject();
        var parameters = request.getAsJsonObject("parameters");
        assertEquals("WORKFLOW_SECRET_FIELD_NOT_ALLOWED", host.execute(request, () -> false).errorCode());
        parameters.addProperty("prompt", "Summarize {{vars.text}}");
        assertEquals("WORKFLOW_SECRET_FIELD_NOT_ALLOWED", host.execute(request, () -> false).errorCode());
        request.getAsJsonObject("inputs").addProperty("text", "-----BEGIN " + "PRIVATE KEY-----\nSYNTHETIC");
        assertEquals("WORKFLOW_SECRET_FIELD_NOT_ALLOWED", host.execute(request, () -> false).errorCode());
        request.getAsJsonObject("inputs").addProperty("text", "Ready");
        parameters.addProperty("prompt", "Authorization: {{vars.text}}");
        assertEquals("WORKFLOW_SECRET_FIELD_NOT_ALLOWED", host.execute(request, () -> false).errorCode());
        assertTrue(sent.isEmpty());
        parameters.addProperty("prompt", "Summarize {{vars.text}}");
        assertTrue(host.execute(request, () -> false).success());
        assertEquals(java.util.List.of("Summarize Ready\nInput data:\n{\"text\":\"Ready\"}"), sent);
    }

    @Test void receiptFailureAfterSmtpAcceptanceRemainsUnknownAndNeverRetries() throws Exception {
        var workflows = mock(InspectionWorkflowStore.class);
        var receipts = mock(InspectionActionStore.class);
        var mail = mock(InspectionMailDelivery.class);
        String id = UUID.randomUUID().toString();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "workflow", "workflow@1", "RUNNING",
                "{}", "{}", 30000, "{}", null, false, false, System.currentTimeMillis(), System.currentTimeMillis(), null));
        when(receipts.claim(any(), any(), any(), any(), any())).thenReturn(true);
        when(receipts.read(id, "report.html")).thenReturn(java.nio.file.Path.of("report.html"));
        when(mail.deliver(org.mockito.ArgumentMatchers.eq(true), org.mockito.ArgumentMatchers.eq(0L), any(), any(), any()))
                .thenReturn(new InspectionMailDelivery.Delivery("ACCEPTED", null, "LOCAL_SMTP"));
        when(receipts.write(any(), any(), any())).thenThrow(new java.io.IOException("Synthetic disk failure"));
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var host = new InspectionHostActions(workflows, receipts, mock(ModelProfileService.class),
                mock(BrowserInspectionArtifactStorage.class), language, mock(InspectionReadCheck.class), mail, mock(InspectionReportService.class), true);
        var request = com.google.gson.JsonParser.parseString("""
                {"runId":"%s","nodeRunId":"mail-run","nodeId":"mail","action":"mail",
                "parameters":{"delivery":"test"},"inputs":{"artifactRef":"report.html"}}
                """.formatted(id)).getAsJsonObject();
        var result = host.execute(request, () -> false);
        assertFalse(result.success());
        assertEquals("MAIL_OUTCOME_UNKNOWN", result.errorCode());
        verify(receipts).finish(org.mockito.ArgumentMatchers.eq(id), org.mockito.ArgumentMatchers.eq("mail-run"),
                org.mockito.ArgumentMatchers.eq("UNKNOWN"), any());
        verify(mail).deliver(org.mockito.ArgumentMatchers.eq(true), org.mockito.ArgumentMatchers.eq(0L), any(), any(), any());
    }

    @Test void exhaustedParentBudgetKeepsCleanupReserveAndDoesNotStartBrowser() throws Exception {
        var workflows = mock(InspectionWorkflowStore.class);
        var receipts = mock(InspectionActionStore.class);
        var flows = mock(InspectionBrowserFlows.class);
        String id = UUID.randomUUID().toString();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "workflow", "workflow@1", "RUNNING",
                "{}", "{}", 1000, "{}", null, false, false, System.currentTimeMillis(), System.currentTimeMillis(), null));
        when(receipts.claim(any(), any(), any(), any(), any())).thenReturn(true);
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var host = new InspectionHostActions(workflows, receipts, mock(ModelProfileService.class),
                mock(BrowserInspectionArtifactStorage.class), language, mock(InspectionReadCheck.class),
                mock(InspectionMailDelivery.class), mock(InspectionReportService.class), false);
        host.setFlows(flows);
        var request = com.google.gson.JsonParser.parseString("""
                {"runId":"%s","nodeRunId":"open-run","nodeId":"open","action":"browserOpen",
                "parameters":{"url":"http://127.0.0.1/","timeoutMs":90000,"steps":[]},"inputs":{}}
                """.formatted(id)).getAsJsonObject();
        var result = host.execute(request, () -> false);
        assertEquals("TIMED_OUT", result.errorCode());
        org.mockito.Mockito.verifyNoInteractions(flows);
        var detail = org.mockito.ArgumentCaptor.forClass(JsonObject.class);
        verify(receipts).finish(any(), any(), org.mockito.ArgumentMatchers.eq("FAILED"), detail.capture());
        assertEquals(3500, detail.getValue().getAsJsonObject("budget").get("cleanupReserveMs").getAsInt());
        assertEquals(90000, detail.getValue().getAsJsonObject("budget").get("nodeTimeoutMs").getAsInt());
        org.junit.jupiter.api.Assertions.assertTrue(detail.getValue().getAsJsonObject("budget").get("runRemainingMs").getAsLong() <= 1000);
    }

}
