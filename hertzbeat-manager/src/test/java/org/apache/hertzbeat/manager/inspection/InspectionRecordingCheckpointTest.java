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

import com.google.gson.JsonParser;
import java.util.UUID;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionRecordingCheckpointTest {
    @Test
    void retainsSupportedRecordingStepsSeparatelyFromTheCanvasAcrossStoreRecreation() {
        var source = source();
        var first = store(source);
        String session = UUID.randomUUID().toString();
        String content = content("""
                {"type":"select","target":"Region","value":"west","locator":{"kind":"role","name":"Region","role":"combobox",
                "frames":[{"kind":"title","name":"Preferences"}]}}
                """);
        var saved = first.save("recording-owner", new InspectionEditorCheckpointStore.Write(null, 0, null,
                session, null, 0, content, UUID.randomUUID().toString()));
        var restored = store(source).get("recording-owner", saved.id());
        assertEquals(content, restored.editorJson());
        assertEquals(0, JsonParser.parseString(restored.editorJson()).getAsJsonObject()
                .getAsJsonObject("canvas").getAsJsonArray("nodes").size());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> first.get("other-owner", saved.id()));
    }

    @Test
    void rejectsCredentialStepsUnsupportedLocatorsAndImagesBeforeSaving() {
        var store = store(source());
        for (String step : java.util.List.of(
                "{\"type\":\"input\",\"target\":\"Password\",\"value\":\"synthetic\",\"locator\":{\"kind\":\"label\",\"name\":\"Password\"}}",
                "{\"type\":\"tap\",\"target\":\"Next\",\"locator\":{\"kind\":\"css\",\"name\":\"#next\"}}",
                "{\"type\":\"navigate\",\"target\":\"/next?token=synthetic\"}")) {
            assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.save("recording-owner",
                    new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(), null, 0,
                            content(step), UUID.randomUUID().toString())));
        }
        String valid = content("{\"type\":\"tap\",\"target\":\"Apply\"}");
        for (String invalid : java.util.List.of(valid.replace("\"phase\":\"review\"", "\"phase\":\"running-code\""),
                valid.replace("\"targetNodeId\":\"\"", "\"image\":\"base64\""))) {
            assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.save("recording-owner",
                    new InspectionEditorCheckpointStore.Write(null, 0, null, UUID.randomUUID().toString(), null, 0,
                            invalid, UUID.randomUUID().toString())));
        }
    }

    private static String content(String step) {
        return "{\"name\":\"Recording fixture\",\"nodeId\":\"\",\"canvas\":{\"nodes\":[],\"edges\":[]},"
                + "\"recording\":{\"runId\":\"11111111-1111-4111-8111-111111111111\",\"scope\":\"root\","
                + "\"sourceCheckpointId\":\"22222222-2222-4222-8222-222222222222\",\"sourceRevision\":1,"
                + "\"phase\":\"review\",\"steps\":[" + step + "],\"captureSteps\":[],\"targetNodeId\":\"\"}}";
    }

    static DriverManagerDataSource source() {
        return PublicB200Schema.fresh("recording");
    }

    static InspectionEditorCheckpointStore store(DriverManagerDataSource source) {
        return new InspectionEditorCheckpointStore(new JdbcTemplate(source), new TransactionTemplate(new DataSourceTransactionManager(source)));
    }
}
