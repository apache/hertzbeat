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

package org.apache.hertzbeat.manager.service.logs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.manager.service.logs.LogFacetCatalogStore.Catalog;
import org.apache.hertzbeat.observability.logs.catalog.LogFacetDefinition;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;

class LogFacetCatalogStoreTest {
    @Test
    void isolatesSameFieldAndRejectsStaleCreateEditAndDelete() {
        var sql = new JdbcTemplate(new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", ""));
        sql.execute("CREATE TABLE hzb_log_facet_catalog(workspace_id VARCHAR PRIMARY KEY,revision BIGINT,definitions TEXT,has_aliases BOOLEAN)");
        var store = new LogFacetCatalogStore(sql);
        var a = new LogFacetDefinition("attribute:code", "Edge code", "HTTP", "measure", "integer", List.of("attribute:a"));
        var b = new LogFacetDefinition("attribute:code", "Backend code", "Worker", "dimension", "string", List.of("attribute:b"));
        var change = new Catalog(0, List.of(a));
        assertEquals(0, store.read("one").revision());
        assertEquals(1, store.save("one", change).revision());
        assertThrows(ResponseStatusException.class, () -> store.save("one", change));
        store.save("two", new Catalog(0, List.of(b)));
        assertEquals(List.of(a), store.aliases("one"));
        assertEquals(List.of(b), store.aliases("two"));
        store.save("one", new Catalog(1, List.of(b)));
        assertThrows(ResponseStatusException.class, () -> store.save("one", new Catalog(1, List.of())));
        store.save("one", new Catalog(2, List.of()));
        assertEquals(new Catalog(3, List.of()), store.read("one"));
        assertEquals(List.of(), store.aliases("one"));
        assertEquals(List.of(b), store.read("two").definitions());
    }
}
