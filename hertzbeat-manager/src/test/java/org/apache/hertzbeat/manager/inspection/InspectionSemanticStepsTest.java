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

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionSemanticStepsTest {
    private static JsonObject definition(String operation) {
        var definition = InspectionBrowserPhaseOrderTest.chain("browserOpen", "browserReady", "browserCheck", "browserClose");
        var nodes = definition.getAsJsonObject("graph").getAsJsonArray("nodes");
        nodes.get(2).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters").addProperty("readyText", "Ready");
        var parameters = nodes.get(3).getAsJsonObject().getAsJsonObject("data").getAsJsonObject("parameters");
        var steps = new JsonArray();
        steps.add(JsonParser.parseString(operation));
        steps.add(JsonParser.parseString("{\"type\":\"assert\",\"target\":\"Complete\"}"));
        parameters.add("steps", steps);
        return definition;
    }

    @Test void rejectsUnsafeSemanticActionsBeforeDraftPersistence() throws Exception {
        var source = InspectionWorkflowStoreTest.source();
        var store = new InspectionWorkflowStore(new JdbcTemplate(source),
                new TransactionTemplate(new DataSourceTransactionManager(source)), null);
        var saved = store.saveDraft(null, "Semantic fixture", 0,
                definition("{\"type\":\"input\",\"target\":\"Search\",\"value\":\"ordinary\",\"locator\":{\"kind\":\"label\",\"name\":\"Search\"}}"));
        for (String operation : java.util.List.of(
                "{\"type\":\"input\",\"target\":\"Password\",\"value\":\"synthetic\",\"locator\":{\"kind\":\"label\",\"name\":\"Password\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"css\",\"name\":\"#next\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"role\",\"role\":\"link\",\"name\":\"Different\"}}",
                "{\"type\":\"navigate\",\"target\":\"//foreign.invalid/\"}",
                "{\"type\":\"navigate\",\"target\":\"/next?token=synthetic\"}")) {
            assertEquals("INVALID_BROWSER_ACTION", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> store.saveDraft(saved.id(), saved.name(), saved.draftVersion(), definition(operation))).getMessage());
        }
        assertEquals(1, store.draft(saved.id()).draftVersion());
    }
}
