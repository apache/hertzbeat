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

package org.apache.hertzbeat.startup.migration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import javax.sql.DataSource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

final class InspectionWorkflowSchemaTestSupport {
    private InspectionWorkflowSchemaTestSupport() {
    }

    static void exercise(DataSource dataSource) {
        var sql = new JdbcTemplate(dataSource);
        sql.update("INSERT INTO hzb_inspection_workflow (id,name,draft_version,published_version,definition_json,updated_at) "
                + "VALUES ('workflow','Cart',1,1,'{}',1)");
        sql.update("INSERT INTO hzb_inspection_workflow_version "
                + "(reference,workflow_id,revision_number,draft_version,name,snapshot_json,created_at) "
                + "VALUES ('workflow@1','workflow',1,1,'Cart','{}',1)");
        sql.update("INSERT INTO hzb_inspection_workflow_run "
                + "(id,workflow_id,workflow_ref,status,snapshot_json,inputs_json,timeout_ms,process_cleaned,cancel_requested,created_at) "
                + "VALUES ('run','workflow','workflow@1','RUNNING','{}','{}',1000,false,false,1)");
        sql.update("INSERT INTO hzb_inspection_workflow_event (run_id,sequence_number,event_type,created_at) "
                + "VALUES ('run',1,'STARTED',1)");
        sql.update("INSERT INTO hzb_inspection_action (run_id,node_run_id,node_id,action_type,state,detail_json,created_at) "
                + "VALUES ('run','step','cart','readCheck','SUCCEEDED','{}',1)");
        String inputs = "{\"note\":\"" + "\u00e9".repeat(40 * 1024) + "\"}";
        sql.update("INSERT INTO hzb_inspection_schedule "
                + "(workflow_id,config_version,workflow_ref,enabled,interval_ms,inputs_json,timeout_ms) "
                + "VALUES ('workflow',1,'workflow@1',true,60000,?,1000)", inputs);
        assertEquals(inputs, sql.queryForObject("SELECT inputs_json FROM hzb_inspection_schedule WHERE workflow_id='workflow'", String.class));
        String addOccurrence = "INSERT INTO hzb_inspection_schedule_occurrence (id,workflow_id,workflow_ref,scheduled_at,status) "
                + "VALUES (?,'workflow','workflow@1',100,'QUEUED')";
        sql.update(addOccurrence, "first");
        assertThrows(DataIntegrityViolationException.class, () -> sql.update(addOccurrence, "second"));
        sql.update("INSERT INTO hzb_shared_variable (id,current_version) VALUES ('threshold',1)");
        sql.update("INSERT INTO hzb_shared_variable_revision (reference,variable_id,version,name,value_type,value_json,created_at) "
                + "VALUES ('threshold@1','threshold',1,'limit','NUMBER','42',1)");
        assertEquals("42", sql.queryForObject("SELECT value_json FROM hzb_shared_variable_revision WHERE reference='threshold@1'", String.class));
        String node = "{\"note\":\"" + "x".repeat(8192) + "\"}";
        String editor = "{\"canvas\":{\"nodes\":[" + String.join(",", java.util.Collections.nCopies(16, node)) + "]}}";
        sql.update("INSERT INTO hzb_inspection_editor_checkpoint "
                + "(id,owner_id,revision,editor_session_id,base_draft_version,editor_json,updated_at) "
                + "VALUES ('checkpoint','owner',1,'session',0,?,1)", editor);
        assertEquals(editor, sql.queryForObject("SELECT editor_json FROM hzb_inspection_editor_checkpoint WHERE id='checkpoint'", String.class));
        sql.update("INSERT INTO hzb_inspection_checkpoint_create "
                + "(owner_key,request_id,fingerprint_version,request_fingerprint,checkpoint_id,created_at) VALUES (?,?,1,?,'checkpoint',1)",
                new byte[32], "request", new byte[32]);
        sql.update("DELETE FROM hzb_inspection_editor_checkpoint WHERE id='checkpoint'");
        assertNull(sql.queryForObject("SELECT checkpoint_id FROM hzb_inspection_checkpoint_create WHERE request_id='request'", String.class));
    }
}
