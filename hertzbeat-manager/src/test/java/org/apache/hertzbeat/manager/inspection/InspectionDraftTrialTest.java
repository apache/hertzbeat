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

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

/** Trials freeze unsaved input without changing saved or published workflow state. */
class InspectionDraftTrialTest {
    @Test
    void freezesUnsavedInputWithoutPublishingAndSharesActiveRunExclusion() throws Exception {
        var store = InspectionWorkflowStoreTest.store();
        var saved = store.saveDraft(null, "Saved", 0, InspectionWorkflowStoreTest.definition());
        var published = store.publish(saved.id(), 1);
        var before = store.draft(saved.id());
        var input = InspectionWorkflowStoreTest.definition();
        input.getAsJsonObject("inputSchema").getAsJsonObject("properties").getAsJsonObject("score").addProperty("minimum", 5);
        var run = store.enqueueDraft(saved.id(), "Trial name", 1, input, new JsonObject(), 5000);
        assertEquals(before, store.draft(saved.id()));
        assertEquals(saved.id() + "@draft-1", run.workflowRef());
        assertEquals(input, InspectionWorkflowStore.object(run.snapshotJson()).getAsJsonObject("definitions").get(run.workflowRef()));
        assertEquals("Trial name", store.runVersion(run.workflowRef()).name());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.version(run.workflowRef()));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.enqueue(published.reference(), new JsonObject(), 5000));
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueueDraft(saved.id(), "Duplicate", 1, input, new JsonObject(), 5000));
        store.finish(run.id(), "CANCELLED", "CANCELLED", new JsonObject(), true);
        var second = store.enqueueDraft(saved.id(), "Next trial", 1, input, new JsonObject(), 5000);
        assertEquals(saved.id() + "@draft-2", second.workflowRef());
        assertEquals(published, store.version(published.reference()));
        assertEquals(before, store.draft(saved.id()));
    }

    @Test
    void newTrialIsHiddenUntilExplicitSaveAndCannotBePublishedDirectly() throws Exception {
        var store = InspectionWorkflowStoreTest.store();
        var run = store.enqueueDraft(null, "Unsaved", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000);
        assertTrue(store.list().isEmpty());
        assertEquals(0, store.draft(run.workflowId()).publishedVersion());
        assertEquals(0, store.draft(run.workflowId()).draftVersion());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.publish(run.workflowId(), 0));
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> store.enqueue(run.workflowRef(), new JsonObject(), 5000));
        store.saveDraft(run.workflowId(), "Saved later", 0, InspectionWorkflowStoreTest.definition());
        assertEquals(1, store.list().size());
        assertEquals(0, store.draft(run.workflowId()).publishedVersion());
        assertEquals("Unsaved", store.runVersion(run.workflowRef()).name());
    }

    @Test
    void rejectedTrialRollsBackContainerAndRejectsStaleDraft() throws Exception {
        var store = InspectionWorkflowStoreTest.store();
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueueDraft(null, "Invalid", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 0));
        assertTrue(store.list().isEmpty());
        var saved = store.saveDraft(null, "Saved", 0, InspectionWorkflowStoreTest.definition());
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> store.enqueueDraft(saved.id(), "Stale", 0, InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000));
        assertTrue(store.runs(saved.id()).isEmpty());
    }
}
