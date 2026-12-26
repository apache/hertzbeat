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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

class MetricGovernanceStoreTest {
    @Test
    void competingBulkCreatePreservesWorkspaceAndUndoHistory() {
        var data = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", "");
        var sql = new JdbcTemplate(data);
        sql.execute("CREATE TABLE hzb_metric_governance(workspace_id VARCHAR,policy_kind VARCHAR,metric_key VARCHAR,metric_name VARCHAR,revision BIGINT,"
                + "setting VARCHAR,previous_setting VARCHAR, PRIMARY KEY(workspace_id,policy_kind,metric_key))");
        var store = new MetricGovernanceStore(sql, new TransactionTemplate(new DataSourceTransactionManager(data)));
        var a = new MetricGovernanceStore.Entry("app_a", "a", 0, "inherit", null);
        var b = new MetricGovernanceStore.Entry("app_b", "b", 0, "inherit", null);
        store.save("w", "percentiles", List.of(new MetricGovernanceStore.Change(b, "disable")));
        assertThrows(ResponseStatusException.class, () -> store.save("w", "percentiles", List.of(
                new MetricGovernanceStore.Change(a, "enable"), new MetricGovernanceStore.Change(b, "enable"))));
        assertTrue(store.settings("w", "percentiles", Set.of("a")).isEmpty());
        assertFalse(store.permitsPercentile("w", "b", "histogram_p95"));
        assertTrue(store.permitsPercentile("other", "b", "histogram_p95"));
        assertTrue(store.settings("w", "historical", Set.of("b")).isEmpty());
        var saved = store.entries("w", "percentiles", Set.of("b")).get("b");
        store.save("w", "percentiles", List.of(new MetricGovernanceStore.Change(saved, saved.previous())));
        assertTrue(store.findPrefix("other", "percentiles", "app_", 101).isEmpty());
        assertTrue(store.findPrefix("w", "percentiles", "appX", 101).isEmpty());
        assertEquals("app_b", store.findPrefix("w", "percentiles", "app_", 101).getFirst().metric());
        assertEquals("disable", store.entries("w", "percentiles", Set.of("b")).get("b").previous());
        assertTrue(store.permitsPercentile("w", "b", "histogram_p95"));
        assertFalse(store.permitsPercentile("w", "b", "histogram_p50"));
    }
}
