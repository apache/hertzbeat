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

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionBrowserStepBudgetTest {
    private static JsonObject definition(int taps, boolean extract) {
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
        nodes.get(2).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters").addProperty("readyText", "Ready");
        var parameters = nodes.get(3).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
        var steps = new JsonArray();
        for (int index = 0; index < taps; index++) steps.add(step("tap"));
        steps.add(step("assert"));
        if (extract) steps.add(step("extract"));
        parameters.add("steps", steps);
        return definition;
    }

    private static JsonObject step(String type) {
        var step = new JsonObject();
        step.addProperty("type", type);
        step.addProperty("target", "Fixture");
        return step;
    }

    @Test void rejectsOverBudgetDraftsBeforePersistenceOrExecution() throws Exception {
        var source = InspectionWorkflowStoreTest.source();
        var store = new InspectionWorkflowStore(new JdbcTemplate(source),
                new TransactionTemplate(new DataSourceTransactionManager(source)), null);
        var saved = store.saveDraft(null, "Budget fixture", 0, definition(11, false));
        for (var oversized : java.util.List.of(definition(12, false), definition(11, true))) {
            assertEquals("BROWSER_STEP_LIMIT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> store.saveDraft(saved.id(), saved.name(), saved.draftVersion(), oversized)).getMessage());
            assertEquals("BROWSER_STEP_LIMIT", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> WorkflowDefinitionValidator.validateExecution(oversized)).getMessage());
        }
        assertEquals(1, store.draft(saved.id()).draftVersion());
    }

    @Test void acceptsExactlyTwelveIncludingAssertionAndOptionalExtraction() {
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition(11, false)));
        assertDoesNotThrow(() -> WorkflowDefinitionValidator.validateExecution(definition(10, true)));
    }
}
