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

import java.util.UUID;
import org.apache.hertzbeat.manager.service.impl.PersonalLogFindingService;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.cfg.JsonNodeFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** Verifies independent private captures and revision-checked edits in the shipped H2 schema. */
class PersonalLogFindingPersistenceTest {
    private static final JsonMapper JSON = new JsonMapper();

    @Test
    void createsFromExactRecordTextAndDeclinesMalformedOrRevisionedSnapshotImports() {
        try (var connection = new SingleConnectionDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "", true)) {
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/mysql/B200__current_schema.sql")).execute(connection);
            var service = new PersonalLogFindingService(new JdbcTemplate(connection));
            var key = UUID.randomUUID();
            String source = """
                    {"kind":"log","title":"Captured order","query":{"signal":"logs","timeRange":"last-30m","start":1000,
                    "end":1200,"timeZone":"UTC","source":"self"},"record":{"logRecordUid":"order","timeUnixNano":"1100000001",
                    "observedTimeUnixNano":null,"severityNumber":9,"severityText":"INFO","body":"Order","traceFlags":null,
                    "traceId":null,"spanId":null,"attributes":{"id":9007199254740993,"amount":1.0000000000000000000000000001},
                    "resource":null,"resourceSchemaUrl":null,"instrumentationScope":null,"scopeSchemaUrl":null,"droppedAttributesCount":0}}
                    """;
            var snapshot = JSON.createObjectNode().put("kind", "logSnapshot").put("snapshot", source);
            var saved = service.save("shop", "A", key, new PersonalLogFindingService.Edit(null, snapshot));
            assertEquals("9007199254740993", saved.cell().at("/record/attributes/id").asString());
            assertEquals("1.0000000000000000000000000001", saved.cell().at("/record/attributes/amount").asString());
            assertEquals(saved.cell().toString(), service.source("shop", "A", key, 0).snapshot());
            assertEquals(400, assertThrows(ResponseStatusException.class, () -> service.save("shop", "A", key,
                    new PersonalLogFindingService.Edit(0L, snapshot))).getStatusCode().value());
            var bad = snapshot.deepCopy().put("snapshot", source + " true");
            assertEquals(400, assertThrows(ResponseStatusException.class, () -> service.save("shop", "A", UUID.randomUUID(),
                    new PersonalLogFindingService.Edit(null, bad))).getStatusCode().value());
            assertEquals(1, service.list("shop", "A", 0).items().size());
        }
    }

    @Test
    void editsTheAnnotationWithoutRewritingCapturedNumbers() {
        try (var connection = new SingleConnectionDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "", true)) {
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/mysql/B200__current_schema.sql")).execute(connection);
            var sql = new JdbcTemplate(connection);
            var service = new PersonalLogFindingService(sql);
            var key = UUID.randomUUID();
            String measure = "1.0000000000000000000000000001";
            var cell = JSON.reader().with(JsonNodeFeature.USE_BIG_DECIMAL_FOR_FLOATS).readTree("""
                    {"kind":"log","title":"Order","query":{"signal":"logs","timeRange":"last-30m","start":1000,
                    "end":1200,"timeZone":"UTC","source":"external"},"record":{
                    "logRecordUid":"order","timeUnixNano":"1100000000","observedTimeUnixNano":null,
                    "severityNumber":17,"severityText":"ERROR","body":"Failed","traceFlags":null,"traceId":null,
                    "spanId":null,"attributes":{"order":9007199254740993,"measure":%s},"resource":null,
                    "resourceSchemaUrl":null,"instrumentationScope":null,"scopeSchemaUrl":null,"droppedAttributesCount":0}}
                    """.formatted(measure));
            service.save("shop", "A", key, new PersonalLogFindingService.Edit(null, cell));
            String stored = sql.queryForObject("SELECT cell_json FROM hzb_log_finding", String.class);
            assertEquals(new PersonalLogFindingService.Source(key, 0L, stored), service.source("shop", "A", key, 0L));
            assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.source("shop", "B", key, 0L)).getStatusCode().value());
            assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.source("elsewhere", "A", key, 0L)).getStatusCode().value());
            var edit = JSON.readValue("""
                    {"revision":0,"annotation":{"title":"Reviewed order","note":"Verified with checkout"}}
                    """, PersonalLogFindingService.Edit.class);
            assertEquals(measure, service.list("shop", "A", 0).items().getFirst().cell().at("/record/attributes/measure").asString());
            assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.save("shop", "B", key, edit)).getStatusCode().value());
            var saved = service.save("shop", "A", key, edit);
            assertEquals(1, saved.revision());
            assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.source("shop", "A", key, 0L)).getStatusCode().value());
            assertEquals("Reviewed order", saved.cell().path("title").asString());
            assertEquals("Verified with checkout", saved.cell().path("note").asString());
            assertEquals("9007199254740993", saved.cell().at("/record/attributes/order").asString());
            assertEquals(measure, saved.cell().at("/record/attributes/measure").asString());
            assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.save("shop", "A", key, edit)).getStatusCode().value());
            assertEquals(saved.cell().toString(), sql.queryForObject("SELECT cell_json FROM hzb_log_finding", String.class));
        }
    }

    @Test
    void isolatesTheSameKeyAcrossReadersAndWorkspaces() {
        var data = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/mysql/B200__current_schema.sql")).execute(data);
        var service = new PersonalLogFindingService(new JdbcTemplate(data));
        var key = UUID.randomUUID();
        var cell = (ObjectNode) JSON.readTree("""
                {"kind":"log","title":"Failed orders","query":{"signal":"logs","timeRange":"last-30m",
                "start":1000,"end":1200,"timeZone":"UTC","source":"external","query":"error"}}
                """);
        var create = new PersonalLogFindingService.Edit(null, cell);
        service.save("shop", "A", key, create);
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.save("shop", "A", key, create)).getStatusCode().value());
        assertEquals(0, service.list("shop", "a", 0).items().size());
        assertEquals(0, service.list("elsewhere", "A", 0).items().size());
        var otherReader = cell.deepCopy().put("note", "Second reader");
        var otherWorkspace = cell.deepCopy().put("note", "Second workspace");
        service.save("shop", "a", key, new PersonalLogFindingService.Edit(null, otherReader));
        service.save("elsewhere", "A", key, new PersonalLogFindingService.Edit(null, otherWorkspace));
        var invalid = cell.deepCopy();
        ((ObjectNode) invalid.get("query")).put("severityCategory", "retired");
        assertEquals(400, assertThrows(ResponseStatusException.class, () ->
                service.save("shop", "A", key, new PersonalLogFindingService.Edit(0L, invalid))).getStatusCode().value());
        assertEquals(new PersonalLogFindingService.Finding(key, 0, cell), service.list("shop", "A", 0).items().getFirst());
        var stale = new PersonalLogFindingService.Edit(0L, cell);
        assertEquals(1, service.save("shop", "A", key, stale).revision());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.save("shop", "A", key, stale)).getStatusCode().value());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> service.remove("shop", "A", key, 0)).getStatusCode().value());
        service.remove("shop", "A", key, 1);
        assertEquals(0, service.list("shop", "A", 0).items().size());
        assertEquals(new PersonalLogFindingService.Finding(key, 0, otherReader), service.list("shop", "a", 0).items().getFirst());
        assertEquals(new PersonalLogFindingService.Finding(key, 0, otherWorkspace), service.list("elsewhere", "A", 0).items().getFirst());
    }
}
