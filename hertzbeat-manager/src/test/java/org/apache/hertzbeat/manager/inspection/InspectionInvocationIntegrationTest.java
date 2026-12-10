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
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verifyNoInteractions;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.apache.hertzbeat.manager.controller.BrowserInspectionArtifactStorage;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;

/** Real source worker -> validated IPC -> host receipts -> H2 -> trajectory, with synthetic read checks only. */
class InspectionInvocationIntegrationTest {
    @TempDir Path home;

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void repeatedFrozenChildrenKeepIndependentDurableIdentities(boolean parallel) throws Exception {
        var proof = execute(parallel, false);
        assertEquals("SUCCEEDED", proof.result.status(), proof.result.errorCode());
        verifyIdentities(proof);
        assertTrue(proof.receipts.stream().allMatch(row -> row.state().equals("COMPLETED")));
        export(parallel ? "parallel" : "repeated", proof);
    }

    @Test void cancellationSettlesEachInterruptedChildWithoutLosingProvenance() throws Exception {
        var proof = execute(true, true);
        assertEquals("CANCELLED", proof.result.status(), proof.result.errorCode());
        verifyIdentities(proof);
        assertTrue(proof.receipts.stream().allMatch(row -> row.state().equals(
                "root".equals(json(row.detailJson()).get("executionScopeId").getAsString()) ? "CANCELLED" : "UNKNOWN")));
        export("cancelled", proof);
    }

    private void verifyIdentities(Proof proof) {
        assertTrue(proof.result.processCleaned());
        var controls = proof.receipts.stream().filter(row -> row.action().equals("control")).toList();
        var checks = proof.receipts.stream().filter(row -> row.action().equals("readCheck")).toList();
        assertEquals(3, controls.size());
        assertEquals(2, checks.size());
        var root = controls.stream().map(row -> json(row.detailJson()))
                .filter(detail -> detail.get("executionScopeId").getAsString().equals("root")).findFirst().orElseThrow();
        assertEquals(2, checks.stream().map(row -> json(row.detailJson()).get("invocationId").getAsString()).distinct().count());
        assertEquals(2, checks.stream().map(row -> json(row.detailJson()).get("executionScopeId").getAsString()).distinct().count());
        for (var check : checks) {
            var detail = json(check.detailJson());
            assertEquals("child@1", detail.get("workflowRef").getAsString());
            assertEquals(root.get("invocationId"), detail.get("parentInvocationId"));
            assertNotEquals("client-forgery", detail.get("invocationId").getAsString());
            var lifecycle = controls.stream().map(row -> json(row.detailJson()))
                    .filter(item -> item.get("invocationId").equals(detail.get("invocationId"))).findFirst().orElseThrow();
            assertEquals(lifecycle.get("executionScopeId"), detail.get("executionScopeId"));
        }
        var trajectory = InspectionTrajectoryProjection.create(proof.run, "Synthetic invocation acceptance", proof.receipts);
        assertEquals(2, trajectory.getAsJsonArray("checks").size());
        assertEquals(3, trajectory.getAsJsonArray("deliveries").size());
        var business = InspectionReportProjection.create(proof.run, "Synthetic", proof.receipts, null);
        assertEquals(0, business.getAsJsonArray("deliveries").size(), "Lifecycle receipts belong to trajectory groups, not business deliveries");
        for (var item : trajectory.getAsJsonArray("checks")) assertTrue(item.getAsJsonObject().has("invocationId"));
    }

    private Proof execute(boolean parallel, boolean cancel) throws Exception {
        String python = System.getProperty("hertzbeat.test.graphon.python");
        String worker = System.getProperty("hertzbeat.test.graphon.worker");
        String imports = System.getProperty("hertzbeat.test.graphon.pythonPath");
        Assumptions.assumeTrue(python != null && worker != null && imports != null, "Explicit optional source runtime paths required");
        var snapshot = snapshot(parallel);
        String id = UUID.randomUUID().toString();
        long now = System.currentTimeMillis();
        var run = new InspectionWorkflowStore.Run(id, "parent", "parent@1", "RUNNING", snapshot.toString(), "{}",
                10000, "{}", null, false, false, now, now, null);
        var source = PublicB200Schema.fresh("invocations");
        var store = new InspectionActionStore(new JdbcTemplate(source), home);
        var workflows = mock(InspectionWorkflowStore.class);
        when(workflows.run(id)).thenReturn(run);
        var models = mock(ModelProfileService.class);
        var mail = mock(InspectionMailDelivery.class);
        var read = mock(InspectionReadCheck.class);
        var cancelled = new AtomicBoolean();
        var both = new CountDownLatch(2);
        when(read.execute(any(), anyLong())).thenAnswer(call -> {
            if (cancel) {
                both.countDown();
                if (!both.await(3, TimeUnit.SECONDS)) throw new AssertionError("Both parallel children must start");
                cancelled.set(true);
                Thread.sleep(10000);
                throw new AssertionError("Driver cancellation must interrupt the host action");
            }
            return json("{\"passed\":true}");
        });
        @SuppressWarnings("unchecked") ObjectProvider<InspectionLanguageAction> language = mock(ObjectProvider.class);
        var host = new InspectionHostActions(workflows, store, models, mock(BrowserInspectionArtifactStorage.class),
                language, read, mail, mock(InspectionReportService.class), false);
        var driver = new GraphonProcessDriver(new GraphonProcessDriver.Configuration(Path.of(python), Path.of(worker), imports));
        var inputs = json("{\"score\":2,\"items\":[2,4],\"invocationId\":\"client-forgery\",\"parentInvocationId\":\"client-forgery\",\"executionScopeId\":\"root\"}");
        var result = driver.execute(id, snapshot, inputs, Duration.ofSeconds(8), host, event -> { }, cancelled::get);
        host.settle(id, result.status());
        verifyNoInteractions(models, mail, language);
        var completed = new InspectionWorkflowStore.Run(id, "parent", "parent@1", result.status(), snapshot.toString(), "{}",
                10000, result.outputs().toString(), result.errorCode(), cancel, false, now, now, System.currentTimeMillis());
        return new Proof(result, completed, store.list(id));
    }

    private JsonObject snapshot(boolean parallel) {
        var value = json("""
            {"schemaVersion":1,"root":"parent@1","profiles":{},"definitions":{
            "parent@1":{"inputSchema":{"type":"object"},"outputSchema":{"type":"object"},"graph":{}},
            "child@1":{"inputSchema":{"type":"object"},"outputSchema":{"type":"object"},"graph":{
              "nodes":[{"id":"start","data":{"type":"start","variables":[]}},
                {"id":"check","data":{"type":"hb.action","action":"readCheck","parameters":{},"inputs":{},"outputSchema":{"type":"object"}}},
                {"id":"end","data":{"type":"end","outputs":[{"variable":"passed","value_selector":["check","passed"]}]}}],
              "edges":[{"source":"start","target":"check"},{"source":"check","target":"end"}]}}}}
            """);
        String nodes = parallel ? """
            [{"id":"start","data":{"type":"start","variables":[]}},
             {"id":"batch","data":{"type":"hb.foreach","workflowRef":"child@1","itemsSelector":["start","items"],"itemInput":"score","concurrency":2}},
             {"id":"end","data":{"type":"end","outputs":[]}}]
            """ : """
            [{"id":"start","data":{"type":"start","variables":[]}},
             {"id":"first","data":{"type":"hb.call","workflowRef":"child@1","inputs":{}}},
             {"id":"second","data":{"type":"hb.call","workflowRef":"child@1","inputs":{}}},
             {"id":"end","data":{"type":"end","outputs":[]}}]
            """;
        var graph = value.getAsJsonObject("definitions").getAsJsonObject("parent@1").getAsJsonObject("graph");
        graph.add("nodes", JsonParser.parseString(nodes));
        graph.add("edges", JsonParser.parseString(parallel
                ? "[{\"source\":\"start\",\"target\":\"batch\"},{\"source\":\"batch\",\"target\":\"end\"}]"
                : "[{\"source\":\"start\",\"target\":\"first\"},{\"source\":\"first\",\"target\":\"second\"},{\"source\":\"second\",\"target\":\"end\"}]"));
        return value;
    }

    private void export(String name, Proof proof) throws Exception {
        String directory = System.getProperty("hertzbeat.test.invocations.export");
        if (directory == null) return;
        var output = new JsonObject();
        output.add("run", new Gson().toJsonTree(proof.run));
        output.add("trajectory", InspectionTrajectoryProjection.create(proof.run, "Synthetic " + name + " invocation acceptance", proof.receipts));
        Path target = Path.of(directory);
        Files.createDirectories(target);
        Files.writeString(target.resolve(name + ".json"), output.toString());
    }

    private static JsonObject json(String value) { return JsonParser.parseString(value).getAsJsonObject(); }

    private record Proof(GraphonProcessDriver.Result result, InspectionWorkflowStore.Run run, List<InspectionActionStore.Receipt> receipts) { }
}
