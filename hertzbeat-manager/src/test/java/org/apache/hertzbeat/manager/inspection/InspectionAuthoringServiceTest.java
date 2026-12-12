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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;

class InspectionAuthoringServiceTest {
    @Test
    void usesSelectedLanguageProfileAndReturnsOnlyTypedProposal() {
        var observed = new AtomicReference<String>();
        InspectionLanguageAction action = (model, prompt, cancelled) -> {
            assertEquals("language@1", model);
            observed.set(prompt);
            return """
                    {"name":"","changes":[{"nodeId":"ready","field":"prompt","value":"Table visible"}],"additions":[]}
                    """;
        };
        var factory = new StaticListableBeanFactory(new java.util.HashMap<>(Map.of("language", action)));
        var service = new InspectionAuthoringService(factory.getBeanProvider(InspectionLanguageAction.class));
        try {
            var proposal = service.propose(request());
            assertEquals("Table visible", proposal.changes().getFirst().value());
            assertTrue(observed.get().contains("firstIdenticalIndex"));
            assertTrue(observed.get().contains("naturalCheck"));
        } finally { service.close(); }
    }

    @Test
    void returnsStableFailureWithoutLeakingAdapterMessages() {
        InspectionLanguageAction action = (model, prompt, cancelled) -> { throw new IllegalStateException("private-provider-detail"); };
        var factory = new StaticListableBeanFactory(new java.util.HashMap<>(Map.of("language", action)));
        var service = new InspectionAuthoringService(factory.getBeanProvider(InspectionLanguageAction.class));
        try {
            assertEquals("AUTHORING_FAILED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> service.propose(request())).getMessage());
        } finally { service.close(); }
    }

    @Test
    void correctsOnceWithOnlySafeRulesAndNeverRetriesIndefinitely() {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        InspectionLanguageAction action = (model, prompt, cancelled) -> {
            assertTrue(prompt.contains("insertableAfterIds"));
            if (calls.incrementAndGet() == 1) return "{\"name\":\"private-model-text\",\"additions\":[]}";
            assertTrue(prompt.contains("$.changes"));
            assertTrue(!prompt.contains("private-model-text"));
            return "{\"name\":\"\",\"changes\":[{\"nodeId\":\"ready\",\"field\":\"prompt\",\"value\":\"Table visible\"}],\"additions\":[]}";
        };
        var factory = new StaticListableBeanFactory(new java.util.HashMap<>(Map.of("language", action)));
        var service = new InspectionAuthoringService(factory.getBeanProvider(InspectionLanguageAction.class));
        try {
            var result = service.propose(request());
            assertEquals(2, result.generation().attempts());
            assertEquals("MISSING_FIELD", result.generation().rejected().getFirst().reason());
            calls.set(0);
            factory.addBean("language", (InspectionLanguageAction) (model, prompt, cancelled) -> {
                calls.incrementAndGet();
                return "{}";
            });
            assertThrows(InspectionAuthoringContract.InvalidProposal.class, () -> service.propose(request()));
            assertEquals(2, calls.get());
        } finally { service.close(); }
    }

    @Test
    void requestsClarificationWithoutRetryingAnEmptyProposal() {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        InspectionLanguageAction action = (model, prompt, cancelled) -> {
            calls.incrementAndGet();
            return "{\"name\":\"\",\"changes\":[],\"additions\":[]}";
        };
        var factory = new StaticListableBeanFactory(Map.of("language", action));
        var service = new InspectionAuthoringService(factory.getBeanProvider(InspectionLanguageAction.class));
        try {
            var failure = assertThrows(InspectionAuthoringContract.InvalidProposal.class, () -> service.propose(request()));
            assertEquals("EMPTY", failure.diagnostic().reason());
            assertEquals(1, calls.get());
        } finally { service.close(); }
    }

    @Test void rejectsSensitiveInstructionsAndVisualPromptsBeforeCallingTheAdapter() {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        InspectionLanguageAction action = (model, prompt, cancelled) -> {
            calls.incrementAndGet();
            return "{}";
        };
        var factory = new StaticListableBeanFactory(new java.util.HashMap<>(Map.of("language", action)));
        var service = new InspectionAuthoringService(factory.getBeanProvider(InspectionLanguageAction.class));
        try {
            var instruction = new InspectionAuthoringContract.Write("language@1", "pwd=EXAMPLE", "ready", request().nodes());
            var prompt = new InspectionAuthoringContract.Write("language@1", "Check", "ready",
                    List.of(new InspectionAuthoringContract.Node("ready", "naturalCheck", Map.of("prompt", "Bearer EXAMPLE"))));
            for (var write : List.of(instruction, prompt)) {
                assertEquals("INVALID_AUTHORING_REQUEST", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                        () -> service.propose(write)).getMessage());
            }
            assertEquals(0, calls.get());
        } finally { service.close(); }
    }

    private static InspectionAuthoringContract.Write request() {
        return new InspectionAuthoringContract.Write("language@1", "Assert the table is visible", "ready",
                List.of(new InspectionAuthoringContract.Node("ready", "naturalCheck", Map.of("prompt", "Ready"))));
    }

    @Test
    void keepsAdmissionSlotsUntilCancelledAdapterCallsActuallyExit() throws Exception {
        var entered = new java.util.concurrent.CountDownLatch(2);
        var release = new java.util.concurrent.CountDownLatch(1);
        var finished = new java.util.concurrent.CountDownLatch(2);
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        InspectionLanguageAction action = (model, prompt, cancelled) -> {
            if (calls.incrementAndGet() <= 2) {
                entered.countDown();
                while (release.getCount() > 0) {
                    try { release.await(); } catch (InterruptedException ignored) { /* Simulate a non-interruptible provider. */ }
                }
            }
            return "{\"name\":\"\",\"changes\":[{\"nodeId\":\"ready\",\"field\":\"prompt\",\"value\":\"Table visible\"}],\"additions\":[]}";
        };
        var factory = new StaticListableBeanFactory(Map.of("language", action));
        var service = new InspectionAuthoringService(factory.getBeanProvider(InspectionLanguageAction.class));
        Runnable caller = () -> {
            try { service.propose(request()); } catch (RuntimeException cancelled) { /* Expected caller interruption. */ }
            finally { finished.countDown(); }
        };
        Thread first = Thread.ofVirtual().start(caller);
        Thread second = Thread.ofVirtual().start(caller);
        try {
            assertTrue(entered.await(2, java.util.concurrent.TimeUnit.SECONDS));
            first.interrupt();
            second.interrupt();
            assertTrue(finished.await(2, java.util.concurrent.TimeUnit.SECONDS));
            assertEquals("AUTHORING_BUSY", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> service.propose(request())).getMessage());
            assertEquals(2, calls.get());
        } finally {
            release.countDown();
            service.close();
        }
    }
}
