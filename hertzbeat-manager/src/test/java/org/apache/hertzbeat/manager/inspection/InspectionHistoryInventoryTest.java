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

import com.google.gson.JsonObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionHistoryInventoryTest {
    @TempDir Path home;

    @Test void countsHiddenTrialsAndUnattachedCheckpointsWithoutReturningDocumentsOrChangingRows() throws Exception {
        var source = InspectionWorkflowStoreTest.source();
        var sql = new JdbcTemplate(source);
        var store = new InspectionWorkflowStore(sql, new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
        store.saveDraft(null, "Preserved plan", 0, InspectionWorkflowStoreTest.definition());
        var trial = store.admitDraft(UUID.randomUUID().toString(), null, "Private trial", 0,
                InspectionWorkflowStoreTest.definition(), new JsonObject(), 5000).run();
        sql.update("insert into hzb_inspection_editor_checkpoint"
                        + "(id,owner_id,revision,editor_session_id,workflow_id,base_draft_version,editor_json,updated_at)"
                        + " values (?,?,?,?,?,?,?,?)", trial.id(), "private-owner", 1,
                UUID.randomUUID().toString(), null, 0, "private-document", 1L);
        Path directory = Files.createDirectories(home.resolve("data/inspection-artifacts/" + trial.id()));
        Files.write(directory.resolve(UUID.randomUUID() + ".png"), new byte[]{1, 2, 3});
        Files.writeString(directory.resolve("retention-index"), "not-an-artifact");
        var inventory = new InspectionHistoryInventory(sql, home);
        var view = inventory.read();
        assertEquals(1L, view.counts().get("visible_plans"));
        assertEquals(1L, view.counts().get("hidden_trial_owners"));
        assertEquals(1L, view.counts().get("trial_checkpoints"));
        assertEquals(1L, view.counts().get("unattached_checkpoints"));
        assertEquals(1L, view.files().counts().get("png"));
        assertEquals(3L, view.files().bytes());
        assertFalse(view.toString().contains("private"));
        assertFalse(view.productRestoreAvailable());
        assertTrue(view.replayProtectionRequired());
        assertEquals(view, inventory.read());
        assertEquals("private-document", sql.queryForObject("select editor_json from hzb_inspection_editor_checkpoint", String.class));
    }
}
