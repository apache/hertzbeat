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
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.spy;

import com.google.gson.JsonParser;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

/** Actual Graphon process plus real isolated H2; no model, browser, network or synthetic production fallback. */
class InspectionGraphExecutionServiceTest {
    private GraphonProcessDriver driver() {
        String python = System.getProperty("hertzbeat.test.graphon.python");
        String worker = System.getProperty("hertzbeat.test.graphon.worker");
        String imports = System.getProperty("hertzbeat.test.graphon.pythonPath");
        Assumptions.assumeTrue(python != null && worker != null && imports != null);
        return new GraphonProcessDriver(new GraphonProcessDriver.Configuration(Path.of(python), Path.of(worker), imports));
    }

    @Test
    void manualRunReportsUnavailableModelIfAccessIsLostAfterAdmission() throws Exception {
        var store = spy(InspectionWorkflowStoreTest.store());
        var draft = store.saveDraft(null, "Revoked profile", 0, InspectionWorkflowStoreTest.definition());
        var version = store.publish(draft.id(), 1);
        doReturn(false).when(store).scheduledExecutionAllowed(any());
        try (var service = new InspectionGraphExecutionService(store, driver(), (request, cancelled) -> {
            throw new AssertionError("Model access must be checked before starting");
        })) {
            var inputs = JsonParser.parseString("{\"score\":17}").getAsJsonObject();
            var accepted = service.submit(version.reference(), inputs, 5000);
            var finished = awaitTerminal(store, accepted.id());
            assertEquals("FAILED", finished.status());
            assertEquals("MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE", finished.errorCode());
            assertTrue(store.events(finished.id()).isEmpty());
        }
    }

    @Test
    void unsavedTrialUsesTheSameGraphDriverWithoutPublication() throws Exception {
        var driver = driver();
        var store = InspectionWorkflowStoreTest.store();
        try (var service = new InspectionGraphExecutionService(store, driver, (request, cancelled) -> {
            throw new AssertionError("This graph contains no host action");
        })) {
            var accepted = service.submitDraft(null, "Synthetic trial", 0, InspectionWorkflowStoreTest.definition(),
                    JsonParser.parseString("{\"score\":17}").getAsJsonObject(), 5000);
            var finished = awaitTerminal(store, accepted.id());
            assertEquals("SUCCEEDED", finished.status(), finished.errorCode());
            assertEquals(17, JsonParser.parseString(finished.outputsJson()).getAsJsonObject().get("score").getAsInt());
            assertTrue(finished.processCleaned());
            assertTrue(store.list().isEmpty());
            assertEquals(0, store.draft(finished.workflowId()).publishedVersion());
        }
    }

    @Test
    void submissionReturnsAndTheActualGraphPersistsItsTerminalResult() throws Exception {
        var driver = driver();
        var store = InspectionWorkflowStoreTest.store();
        var child = store.saveDraft(null, "Child", 0, InspectionWorkflowStoreTest.definition());
        var childVersion = store.publish(child.id(), 1);
        var definition = InspectionWorkflowStoreTest.definition();
        var graph = definition.getAsJsonObject("graph");
        graph.getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"child","data":{"type":"hb.call","workflowRef":"%s","inputs":{"score":["start","score"]}}}
                """.formatted(childVersion.reference())));
        graph.getAsJsonArray("nodes").get(1).getAsJsonObject().getAsJsonObject("data").getAsJsonArray("outputs")
                .get(0).getAsJsonObject().add("value_selector", JsonParser.parseString("[\"child\",\"score\"]"));
        graph.add("edges", JsonParser.parseString("""
                [{"source":"start","target":"child"},{"source":"child","target":"end"}]
                """));
        var parent = store.saveDraft(null, "Parent", 0, definition);
        var version = store.publish(parent.id(), 1);
        try (var service = new InspectionGraphExecutionService(store, driver, (request, cancelled) -> {
            throw new AssertionError("This graph contains no host action");
        })) {
            var accepted = service.submit(version.reference(), JsonParser.parseString("{\"score\":8}").getAsJsonObject(), 5000);
            var finished = awaitTerminal(store, accepted.id());
            assertEquals("SUCCEEDED", finished.status(), finished.errorCode());
            assertEquals(8, JsonParser.parseString(finished.outputsJson()).getAsJsonObject().get("score").getAsInt());
            assertTrue(finished.processCleaned());
            assertTrue(store.events(finished.id()).stream().anyMatch(event -> event.containerId() != null
                    && event.containerId().startsWith("child:")));
            assertFalse(store.events(finished.id()).isEmpty());
        }
    }

    @Test
    void invalidTypedInputsAreDurablyFailedWithoutAnExternalAction() throws Exception {
        var driver = driver();
        var store = InspectionWorkflowStoreTest.store();
        var draft = store.saveDraft(null, "Invalid input proof", 0, InspectionWorkflowStoreTest.definition());
        var version = store.publish(draft.id(), 1);
        try (var service = new InspectionGraphExecutionService(store, driver, (request, cancelled) -> {
            throw new AssertionError("Invalid input cannot dispatch an action");
        })) {
            var accepted = service.submit(version.reference(), JsonParser.parseString("{\"score\":\"wrong\"}").getAsJsonObject(), 5000);
            var finished = awaitTerminal(store, accepted.id());
            assertEquals("FAILED", finished.status());
            assertEquals("INPUT_SCHEMA", finished.errorCode());
            assertTrue(finished.processCleaned());
        }
    }

    @Test
    void cancellationPersistsForActiveAndQueuedRuns() throws Exception {
        var driver = driver();
        var store = InspectionWorkflowStoreTest.store();
        var definition = InspectionWorkflowStoreTest.definition();
        var graph = definition.getAsJsonObject("graph");
        graph.getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"report","data":{"type":"hb.action","action":"report","inputs":{},"outputSchema":{"type":"object"}}}
                """));
        graph.add("edges", JsonParser.parseString("""
                [{"source":"start","target":"report"},{"source":"report","target":"end"}]
                """));
        var first = store.saveDraft(null, "Active cancellation", 0, definition);
        var second = store.saveDraft(null, "Queued cancellation", 0, definition);
        var firstVersion = store.publish(first.id(), 1);
        var secondVersion = store.publish(second.id(), 1);
        var entered = new CountDownLatch(1);
        try (var service = new InspectionGraphExecutionService(store, driver, (request, cancelled) -> {
            entered.countDown();
            Thread.sleep(10_000);
            throw new AssertionError("The host action must be interrupted");
        })) {
            var input = JsonParser.parseString("{\"score\":8}").getAsJsonObject();
            var active = service.submit(firstVersion.reference(), input, 5000);
            assertTrue(entered.await(4, TimeUnit.SECONDS));
            var queued = service.submit(secondVersion.reference(), input, 5000);
            service.cancel(queued.id());
            service.cancel(active.id());
            assertEquals("CANCELLED", awaitTerminal(store, active.id()).status());
            assertEquals("CANCELLED", awaitTerminal(store, queued.id()).status());
            assertTrue(store.run(active.id()).processCleaned());
            assertTrue(store.run(queued.id()).processCleaned());
        }
    }

    @Test
    void tenIndependentPublishedChildrenRunInOrderWithFrozenBindings() throws Exception {
        var driver = driver();
        var store = InspectionWorkflowStoreTest.store();
        var parentDefinition = InspectionWorkflowStoreTest.definition();
        var graph = parentDefinition.getAsJsonObject("graph");
        var nodes = graph.getAsJsonArray("nodes");
        var edges = new com.google.gson.JsonArray();
        String previous = "start";
        for (int index = 0; index < 10; index++) {
            var child = store.saveDraft(null, "Batch child " + index, 0, InspectionWorkflowStoreTest.definition());
            var version = store.publish(child.id(), 1);
            String id = "check-" + index;
            nodes.add(JsonParser.parseString("""
                    {"id":"%s","data":{"type":"hb.call","workflowRef":"%s","inputs":{"score":["%s","score"]}}}
                    """.formatted(id, version.reference(), previous)));
            edges.add(JsonParser.parseString("{\"source\":\"%s\",\"target\":\"%s\"}".formatted(previous, id)));
            previous = id;
        }
        edges.add(JsonParser.parseString("{\"source\":\"check-9\",\"target\":\"end\"}"));
        graph.add("edges", edges);
        nodes.get(1).getAsJsonObject().getAsJsonObject("data").getAsJsonArray("outputs").get(0).getAsJsonObject()
                .add("value_selector", JsonParser.parseString("[\"check-9\",\"score\"]"));
        var parent = store.saveDraft(null, "Ten-check synthetic batch", 0, parentDefinition);
        var version = store.publish(parent.id(), 1);
        try (var service = new InspectionGraphExecutionService(store, driver, (request, cancelled) -> {
            throw new AssertionError("No external action belongs in this batch");
        })) {
            var run = service.submit(version.reference(), JsonParser.parseString("{\"score\":42}").getAsJsonObject(), 5000);
            var result = awaitTerminal(store, run.id());
            assertEquals("SUCCEEDED", result.status(), result.errorCode());
            assertEquals(42, JsonParser.parseString(result.outputsJson()).getAsJsonObject().get("score").getAsInt());
            long children = store.events(run.id()).stream().map(InspectionWorkflowStore.Event::containerId)
                    .filter(java.util.Objects::nonNull).filter(id -> id.startsWith("check-")).distinct().count();
            assertEquals(10, children);
            assertTrue(result.processCleaned());
        }
    }

    @Test
    void dynamicBatchRunsThroughActualJavaIpcConcurrentlyWithOrderedOutputs() throws Exception {
        var driver = driver();
        var store = InspectionWorkflowStoreTest.store();
        var child = InspectionWorkflowStoreTest.definition();
        child.getAsJsonObject("graph").getAsJsonArray("nodes").add(JsonParser.parseString("""
                {"id":"action","data":{"type":"hb.action","action":"report","inputs":{"score":["start","score"]},"outputSchema":{"type":"object"}}}
                """));
        child.getAsJsonObject("graph").add("edges", JsonParser.parseString("""
                [{"source":"start","target":"action"},{"source":"action","target":"end"}]
                """));
        var draft = store.saveDraft(null, "Parallel child", 0, child);
        String ref = store.publish(draft.id(), 1).reference();
        var definition = JsonParser.parseString("""
                {"inputSchema":{"type":"object","properties":{"items":{"type":"array","items":{"type":"integer"}}}},
                 "outputSchema":{"type":"object","properties":{"results":{"type":"array"}}},
                 "graph":{"nodes":[{"id":"start","data":{"type":"start","variables":[]}},
                  {"id":"batch","data":{"type":"hb.foreach","workflowRef":"%s","itemsSelector":["start","items"],"itemInput":"score","concurrency":2}},
                  {"id":"end","data":{"type":"end","outputs":[{"variable":"results","value_selector":["batch","results"]}]}}],
                 "edges":[{"source":"start","target":"batch"},{"source":"batch","target":"end"}]}}
                """.formatted(ref)).getAsJsonObject();
        var parent = store.saveDraft(null, "Dynamic batch", 0, definition);
        var version = store.publish(parent.id(), 1);
        var active = new java.util.concurrent.atomic.AtomicInteger();
        var maximum = new java.util.concurrent.atomic.AtomicInteger();
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        try (var service = new InspectionGraphExecutionService(store, driver, (request, cancelled) -> {
            int count = active.incrementAndGet();
            maximum.accumulateAndGet(count, Math::max);
            calls.incrementAndGet();
            try { Thread.sleep(100); }
            finally { active.decrementAndGet(); }
            return new GraphonProcessDriver.ActionResult(true, new com.google.gson.JsonObject(), null);
        })) {
            var accepted = service.submit(version.reference(), JsonParser.parseString("{\"items\":[0,1,2,3,4,5,6,7,8,9]}").getAsJsonObject(), 6000);
            var result = awaitTerminal(store, accepted.id());
            assertEquals("SUCCEEDED", result.status(), result.errorCode());
            var outputs = JsonParser.parseString(result.outputsJson()).getAsJsonObject().getAsJsonArray("results");
            for (int index = 0; index < 10; index++) assertEquals(index, outputs.get(index).getAsJsonObject().get("score").getAsInt());
            assertEquals(10, calls.get());
            assertEquals(2, maximum.get());
            assertTrue(result.processCleaned());
        }
    }

    private InspectionWorkflowStore.Run awaitTerminal(InspectionWorkflowStore store, String id) throws Exception {
        long until = System.nanoTime() + Duration.ofSeconds(8).toNanos();
        while (System.nanoTime() < until) {
            var run = store.run(id);
            if (!"QUEUED".equals(run.status()) && !"RUNNING".equals(run.status())) return run;
            Thread.sleep(20);
        }
        throw new AssertionError("The durable run did not reach a terminal state");
    }
}
