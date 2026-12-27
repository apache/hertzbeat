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

package org.apache.hertzbeat.manager.setup.workflow;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import java.util.UUID;
import org.apache.hertzbeat.manager.service.impl.IncidentGraphEvidence;
import org.apache.hertzbeat.manager.service.impl.WorkspaceIncidentService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Checks atomic graph declarations, workspace reads and retries using the real migration. */
class WorkspaceIncidentPersistenceTest {
    private static final JsonMapper JSON = new JsonMapper();
    private static final UUID KEY = UUID.randomUUID();
    private static final JsonNode SIGNAL = JSON.readTree("""
            {"query":{"signal":"metrics","start":1000,"end":2000},"reads":[{"frames":[[1000,-1],[2000,0]]}]}
            """);
    private final IncidentGraphEvidence evidence = mock(IncidentGraphEvidence.class);
    private WorkspaceIncidentService incidents;
    private final WorkspaceIncidentService.Declaration declaration =
            new WorkspaceIncidentService.Declaration("Queue pressure", "SEV2", SIGNAL);

    @BeforeEach
    void createDatabase() throws java.io.IOException {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        var migration = new ClassPathResource("db/migration/h2/V200__create_entity_foundation.sql")
                .getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        var jdbc = new JdbcTemplate(db);
        int table = migration.indexOf("CREATE TABLE hzb_workspace_incident (");
        jdbc.execute(migration.substring(table, migration.indexOf(';', table)));
        incidents = new WorkspaceIncidentService(jdbc, evidence);
    }

    @Test
    void retriesRetainTheFirstMeasurementAndScopeTheDirectory() {
        var saved = incidents.declare("harbor", "operator", KEY, declaration);
        assertEquals(saved, incidents.declare("harbor", "operator", KEY, declaration));
        org.mockito.Mockito.verify(evidence).verify("harbor", SIGNAL);
        verifyNoMoreInteractions(evidence);
        assertEquals(SIGNAL, incidents.get("harbor", KEY).signal());
        assertEquals("operator", saved.creator());
        assertEquals(1, incidents.list("harbor", 0).items().size());
        assertEquals(0, incidents.list("orchard", 0).items().size());
        assertEquals(404, assertThrows(ResponseStatusException.class, () -> incidents.get("orchard", KEY)).getStatusCode().value());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> incidents.declare("harbor", "operator", KEY,
                new WorkspaceIncidentService.Declaration("Changed", "SEV1", SIGNAL))).getStatusCode().value());
        incidents.declare("orchard", "second", KEY, declaration);
        assertEquals("second", incidents.get("orchard", KEY).creator());
        assertEquals("operator", incidents.get("harbor", KEY).creator());
    }

    @Test
    void rejectedEvidenceOrMissingSeverityLeavesTheDirectoryEmpty() {
        org.mockito.Mockito.doThrow(new ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT))
                .when(evidence).verify("harbor", SIGNAL);
        assertThrows(ResponseStatusException.class, () -> incidents.declare("harbor", "operator", KEY, declaration));
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> incidents.declare("harbor", "operator", KEY,
                new WorkspaceIncidentService.Declaration("Example", "", SIGNAL))).getStatusCode().value());
        assertEquals(0, incidents.list("harbor", 0).items().size());
    }
}
