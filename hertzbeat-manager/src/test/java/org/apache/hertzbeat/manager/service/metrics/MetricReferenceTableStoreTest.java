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

package org.apache.hertzbeat.manager.service.metrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.common.observability.dto.log.LogSubquery;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;
import org.apache.hertzbeat.observability.logs.pipeline.LogLookup;
import org.apache.hertzbeat.observability.metrics.reference.MetricReferenceLookup;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

class MetricReferenceTableStoreTest {
    private static final String TABLE = "stations";
    private static final String CSV = "\uFEFFid,city,area\r\n01,\"Oakland, CA\",coast\r\n02,\"Line 1\nLine \"\"2\"\"\",coast\r\n03,,\r\n";
    private EmbeddedDatabase data;
    private MetricReferenceTableStore store;

    @BeforeEach
    void open() {
        data = new EmbeddedDatabaseBuilder().generateUniqueName(true).setType(EmbeddedDatabaseType.H2).build();
        new JdbcTemplate(data).execute("SET MODE MySQL");
        Path root = Files.isDirectory(Path.of("hertzbeat-startup")) ? Path.of("") : Path.of("..");
        var migration = root.resolve("hertzbeat-startup/src/main/resources/db/migration/mysql/B200__current_schema.sql");
        new ResourceDatabasePopulator(new FileSystemResource(migration)).execute(data);
        store = new MetricReferenceTableStore(new JdbcTemplate(data), new ObjectMapper(),
                new TransactionTemplate(new DataSourceTransactionManager(data)));
    }

    @Test
    void lookupUsesTheWorkspacePrimaryKeyAndCurrentImportRevision() {
        var reference = new LogLookup.Reference("products", "name");
        var owner = store.save("one", new MetricReferenceTableStore.Import("products", null, "id", "id,name\n01,cafe\n02,"));
        store.save("two", new MetricReferenceTableStore.Import("products", null, "id", "id,name\n01,peer"));
        assertEquals(Map.of("01", "cafe"), store.column("one", reference));
        assertEquals(Map.of("01", "peer"), store.column("two", reference));
        store.save("one", new MetricReferenceTableStore.Import("products", owner.revision(), "id", "id,name\n01,coffee"));
        assertEquals(Map.of("01", "coffee"), store.column("one", reference));
        assertThrows(IllegalArgumentException.class, () -> store.validate("one", new LogLookup.Reference("products", "absent")));
        assertThrows(MetricReferenceLookup.MissingTable.class, () -> store.column("three", reference));
    }

    @AfterEach
    void close() {
        data.shutdown();
    }

    @Test
    void retainsQuotedValuesAndBlankCellsWithoutMatchingOtherWorkspaces() {
        var first = store.save("west", request(null, CSV));
        var second = store.save("east", request(null, "id,city,area\n01,Other,plain"));
        var join = new MetricReferenceJoin(TABLE, "left", "station", "id", List.of("city", "area"));
        var west = store.resolve("west", join, Set.of("01", "02", "03", "04"));
        assertEquals(first.revision(), west.revision());
        assertEquals(Map.of("01", Map.of("city", "Oakland, CA", "area", "coast"),
                "02", Map.of("city", "Line 1\nLine \"2\"", "area", "coast"), "03", Map.of()), west.matches());
        assertEquals(Map.of("01", Map.of("city", "Other", "area", "plain")), store.resolve("east", join, Set.of("01", "03")).matches());
        assertNotEquals(first.revision(), second.revision());
        var alternate = new MetricReferenceJoin(TABLE, "inner", "station", "area", List.of("city"));
        assertThrows(IllegalArgumentException.class, () -> store.resolve("west", alternate, Set.of("coast")));
        assertEquals(Map.of(), store.resolve("west", alternate, Set.of("unknown")).matches());
        assertEquals(Map.of("plain", Map.of("city", "Other")), store.resolve("east", alternate, Set.of("plain")).matches());
    }

    @Test
    void replacesOnlyCurrentRevisionAndRejectsInvalidImportsAtomically() {
        var first = store.save("w", request(null, CSV));
        for (String csv : List.of("id,area\nA,x\nA,y", "id,area\n,x", "id,area\nA", "id,id\nA,B",
                "id,area\nA,\"unclosed", "other,area\nA,B", "id,__name__\nA,B")) {
            assertThrows(IllegalArgumentException.class, () -> store.save("w", request(first.revision(), csv)));
        }
        assertEquals(first, store.read("w", TABLE));
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> store.save("w", request(null, CSV))).getStatusCode().value());
        var second = store.save("w", request(first.revision(), "id,city\n01,Bay"));
        assertEquals(1, second.rowCount());
        assertEquals(List.of("id", "city"), second.columns());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> store.save("w", request(first.revision(), CSV))).getStatusCode().value());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> store.delete("w", TABLE, first.revision())).getStatusCode().value());
        assertEquals(second, store.read("w", TABLE));
        store.delete("w", TABLE, second.revision());
        assertEquals(404, assertThrows(ResponseStatusException.class, () -> store.read("w", TABLE)).getStatusCode().value());
        assertEquals(0, new JdbcTemplate(data).queryForObject("SELECT count(*) FROM hzb_metric_reference_cell", Integer.class));
    }

    @Test
    void readsOneCompleteLogKeyColumnAtItsWorkspaceRevision() {
        var west = store.save("west", request(null, "id,city\n1,Oak\n2,oak\n3,Oak\n4,"));
        var east = store.save("east", request(null, "id,city\n1,O'Brien"));
        var reference = new LogSubquery.Reference(TABLE, "city");
        var column = store.membership("west", reference);
        assertEquals(west.revision(), column.revision());
        assertEquals(List.of("Oak", "Oak", "oak"), java.util.Arrays.stream(column.delimitedKeys().split("\0")).sorted().toList());
        assertEquals(new LogSubquery.Membership(east.revision(), "O'Brien"), store.membership("east", reference));
        assertThrows(IllegalArgumentException.class, () -> store.membership("west", new LogSubquery.Reference(TABLE, "unknown")));
        assertEquals(404, assertThrows(ResponseStatusException.class, () -> store.membership("other", reference)).getStatusCode().value());
        var replaced = store.save("west", request(west.revision(), "id,city"));
        assertEquals(new LogSubquery.Membership(replaced.revision(), ""), store.membership("west", reference));
    }

    @Test
    void pagesByTableNameInsideTheWorkspace() {
        for (int i = 0; i < 52; i++) {
            store.save("w", new MetricReferenceTableStore.Import("table_%02d".formatted(i), null, "id", "id"));
        }
        store.save("other", new MetricReferenceTableStore.Import("table_49a", null, "id", "id"));
        var first = store.list("w", null);
        assertEquals(50, first.items().size());
        assertEquals("table_49", first.next());
        var last = store.list("w", first.next());
        assertEquals(List.of("table_50", "table_51"), last.items().stream().map(MetricReferenceTableStore.Summary::name).toList());
        assertNull(last.next());
        assertFalse(store.list("other", null).items().isEmpty());
    }

    private MetricReferenceTableStore.Import request(UUID revision, String csv) {
        return new MetricReferenceTableStore.Import(TABLE, revision, "id", csv);
    }
}
