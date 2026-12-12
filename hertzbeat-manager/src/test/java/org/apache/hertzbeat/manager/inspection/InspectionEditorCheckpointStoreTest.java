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

import java.util.UUID;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionEditorCheckpointStoreTest {
    @Test
    void incompleteGraphRoundTripIsOwnerScopedAndRejectsStaleTabsAndSecretFields() throws Exception {
        var source = PublicB200Schema.fresh("checkpoint");
        var store = new InspectionEditorCheckpointStore(new JdbcTemplate(source), new TransactionTemplate(new DataSourceTransactionManager(source)));
        String session = UUID.randomUUID().toString();
        String nextSession = UUID.randomUUID().toString();
        String editor = "{\"name\":\"\",\"nodeId\":\"start\",\"canvas\":{\"nodes\":[{\"id\":\"start\",\"type\":\"login\",\"data\":{\"credentialRef\":\"\"}}],\"edges\":[]}}";
        var first = store.save("owner-a", new InspectionEditorCheckpointStore.Write(null, 0, null, session, null, 0, editor, UUID.randomUUID().toString()));
        assertEquals(editor, store.get("owner-a", first.id()).editorJson());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.get("owner-b", first.id()));
        var updated = store.save("owner-a", new InspectionEditorCheckpointStore.Write(first.id(), 1, session, nextSession, null, 0, editor, null));
        assertEquals(2, updated.revision());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.save("owner-a",
                new InspectionEditorCheckpointStore.Write(first.id(), 1, session, session, null, 0, editor, null)));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.save("owner-a",
                new InspectionEditorCheckpointStore.Write(first.id(), 2, session, session, null, 0, editor, null)));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.save("owner-a",
                new InspectionEditorCheckpointStore.Write(null, 0, null, session, null, 0, editor.replace("credentialRef", "password"), UUID.randomUUID().toString())));
        String withAuthoring = editor.replace("\"nodeId\":",
                "\"authoring\":{\"instruction\":\"Set readiness timeout to 30 seconds\",\"model\":\"language@1\",\"vision\":\"\",\"scope\":\"start\"},\"nodeId\":");
        var checkpoint = store.save("owner-a", new InspectionEditorCheckpointStore.Write(null, 0, null, session, null, 0, withAuthoring, UUID.randomUUID().toString()));
        assertEquals(withAuthoring, checkpoint.editorJson());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.save("owner-a",
                new InspectionEditorCheckpointStore.Write(null, 0, null, session, null, 0, withAuthoring.replace("instruction", "password"), UUID.randomUUID().toString())));
        assertEquals(2, store.get("owner-a", first.id()).revision());
    }
}
