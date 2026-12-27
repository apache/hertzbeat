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

package org.apache.hertzbeat.startup;

import java.util.UUID;
import org.apache.hertzbeat.manager.service.metrics.DerivedMetricStore;
import org.apache.hertzbeat.observability.metrics.derived.DerivedMetric;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

class DerivedMetricLifecycleTest {
    @Test
    void reopensWorkspaceDefinitionsAndRejectsStaleChangesAfterRecreation() {
        var database = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/h2/B200__current_schema.sql")).execute(database);
        var sql = new JdbcTemplate(database);
        var store = new DerivedMetricStore(sql);
        var name = "derived.health";
        var ratio = new DerivedMetric("good", "bad", "a / (a + b)");
        var count = new DerivedMetric("good", null, "a");
        var saved = store.save("one", name, null, ratio);
        var other = store.save("two", name, null, count);
        store = new DerivedMetricStore(sql);
        assertEquals(saved, store.list("one", null).items().getFirst());
        assertEquals(count, store.find("two", name));
        var revised = store.save("one", name, saved.revision(), count);
        assertNotEquals(saved.revision(), revised.revision());
        store.delete("one", name, revised.revision());
        assertNull(store.find("one", name));
        var recreated = store.save("one", name, null, ratio);
        var reopened = new DerivedMetricStore(sql);
        assertThrows(ResponseStatusException.class, () -> reopened.save("one", name, null, count));
        assertThrows(ResponseStatusException.class, () -> reopened.save("one", name, revised.revision(), count));
        assertThrows(ResponseStatusException.class, () -> reopened.delete("one", name, saved.revision()));
        assertThrows(ResponseStatusException.class, () -> reopened.delete("two", name, recreated.revision()));
        assertEquals(other, reopened.list("two", null).items().getFirst());
    }
}
