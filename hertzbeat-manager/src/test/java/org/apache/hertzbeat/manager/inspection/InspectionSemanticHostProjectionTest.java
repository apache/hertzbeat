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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserVisualResult;
import org.apache.hertzbeat.manager.controller.BrowserInspectionArtifactStorage;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

class InspectionSemanticHostProjectionTest {
    @Test void preservesSemanticLocatorsAfterPublicVariableExpansionAndStaticNavigation() throws Exception {
        var fixture = fixture();
        var host = fixture.host();
        var request = fixture.request();
        var flows = fixture.flows();
        var result = host.execute(request, () -> false);
        assertTrue(result.success(), result.errorCode());
        var task = ArgumentCaptor.forClass(JsonObject.class);
        verify(flows).execute(any(), any(), any(), any(), task.capture(), any(), anyLong(), anyLong(), any());
        var steps = task.getValue().getAsJsonArray("steps");
        assertEquals("Search", steps.get(0).getAsJsonObject().getAsJsonObject("locator").get("name").getAsString());
        assertEquals("edited ordinary query", steps.get(0).getAsJsonObject().get("value").getAsString());
        assertEquals("/next", steps.get(1).getAsJsonObject().get("navigation").getAsString());
    }

    @Test void rejectsUnsafeExpandedLocatorsBeforeCallingFlows() throws Exception {
        for (String value : java.util.List.of("Password", "/search?q=private", "//foreign.test/path?x=1", "https://foreign.test/?x=1")) {
            var fixture = fixture();
            fixture.request().getAsJsonObject("inputs").addProperty("field", value);
            var result = fixture.host().execute(fixture.request(), () -> false);
            assertFalse(result.success(), value);
            verifyNoInteractions(fixture.flows());
        }
    }

    @Test void rejectsInvalidPathsTemplatesUnknownFieldsAndNonStringValuesBeforeCallingFlows() throws Exception {
        for (String path : java.util.List.of("/{{vars.destination}}", "//foreign.test/path", "https://foreign.test/path",
                "https://user@foreign.test/path", "/%2e%2e/private", "/path?query=private", "/path#fragment", "/a\\b")) {
            var fixture = fixture();
            steps(fixture).get(1).getAsJsonObject().addProperty("navigation", path);
            var result = fixture.host().execute(fixture.request(), () -> false);
            assertFalse(result.success(), path);
            verifyNoInteractions(fixture.flows());
        }
        for (String field : java.util.List.of("target", "value", "unknown")) {
            var fixture = fixture();
            steps(fixture).get(0).getAsJsonObject().addProperty(field, 123);
            assertFalse(fixture.host().execute(fixture.request(), () -> false).success());
            verifyNoInteractions(fixture.flows());
        }
        var fixture = fixture();
        steps(fixture).get(0).getAsJsonObject().getAsJsonObject("locator").addProperty("name", true);
        assertFalse(fixture.host().execute(fixture.request(), () -> false).success());
        verifyNoInteractions(fixture.flows());
    }

    private static com.google.gson.JsonArray steps(Fixture fixture) {
        return fixture.request().getAsJsonObject("parameters").getAsJsonArray("steps");
    }

    private static Fixture fixture() throws Exception {
        var workflows = mock(InspectionWorkflowStore.class);
        var receipts = mock(InspectionActionStore.class);
        var flows = mock(InspectionBrowserFlows.class);
        String id = UUID.randomUUID().toString();
        when(workflows.run(id)).thenReturn(new InspectionWorkflowStore.Run(id, "workflow", "workflow@1", "RUNNING",
                "{}", "{}", 30000, "{}", null, false, false, System.currentTimeMillis(), System.currentTimeMillis(), null));
        when(receipts.claim(any(), any(), any(), any(), any())).thenReturn(true);
        when(flows.execute(any(), any(), any(), any(), any(), any(), anyLong(), anyLong(), any()))
                .thenReturn(new BrowserVisualResult("fixture", true, null, 1, false, "REAL_BROWSER", "COMPLETE", java.util.List.of(),
                        "NOT_STARTED", "MISSING", "COMPLETE", "none", null, 0, 0));
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var host = new InspectionHostActions(workflows, receipts, mock(ModelProfileService.class),
                mock(BrowserInspectionArtifactStorage.class), language, mock(InspectionReadCheck.class),
                mock(InspectionMailDelivery.class), mock(InspectionReportService.class), false);
        host.setFlows(flows);
        var request = JsonParser.parseString("""
                {"runId":"%s","nodeRunId":"check-run","nodeId":"check","action":"browserCheck",
                "parameters":{"url":"http://127.0.0.1/","steps":[
                  {"type":"input","target":"{{vars.field}}","value":"{{vars.query}}","locator":{"kind":"label","name":"{{vars.field}}"}},
                  {"type":"tap","target":"Next","locator":{"kind":"role","name":"Next","role":"link"},"navigation":"/next"}]},
                "inputs":{"field":"Search","query":"edited ordinary query","destination":"next"}}
                """.formatted(id)).getAsJsonObject();
        return new Fixture(host, request, flows);
    }

    private record Fixture(InspectionHostActions host, JsonObject request, InspectionBrowserFlows flows) { }
}
