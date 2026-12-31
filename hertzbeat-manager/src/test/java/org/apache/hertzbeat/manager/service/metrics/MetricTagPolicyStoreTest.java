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
import java.util.UUID;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

class MetricTagPolicyStoreTest {

    @Test
    void bulkConflictRollsBackEarlierNameAndRestoresPriorPolicy() {
        var data = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", "");
        var sql = new JdbcTemplate(data);
        sql.execute("CREATE TABLE hzb_metric_tag_policy (workspace_id VARCHAR,metric_name VARCHAR, revision BIGINT,"
                + "policy_json VARCHAR, previous_json VARCHAR, PRIMARY KEY(workspace_id,metric_name))");
        var store = new MetricTagPolicyStore(sql, new ObjectMapper(), new TransactionTemplate(new DataSourceTransactionManager(data)));
        var excluded = new MetricTagPolicy("exclude", List.of("rack"));
        var included = new MetricTagPolicy("include", List.of("team"));
        store.save("w", List.of(new MetricTagPolicyStore.Change("z", 0, excluded)));
        assertThrows(ResponseStatusException.class, () -> store.save("w", List.of(
                new MetricTagPolicyStore.Change("a", 0, included), new MetricTagPolicyStore.Change("z", 0, included))));
        assertEquals(0, store.read("w", "a").revision());
        var old = store.read("w", "z");
        store.save("w", List.of(new MetricTagPolicyStore.Change("z", old.revision(), old.previous())));
        assertEquals(MetricTagPolicy.ALL, store.read("w", "z").policy());
        assertEquals(excluded, store.read("w", "z").previous());
        assertEquals(0, store.read("different", "z").revision());
    }

    @Test
    void allowlistRetainsProtectedDimensions() {
        var policy = new MetricTagPolicy("include", List.of());
        assertTrue(policy.allows("service_name"));
        assertTrue(policy.allows("job"));
        assertTrue(policy.allows("instance"));
        assertTrue(policy.allows("hertzbeat_workspace_id"));
        assertFalse(policy.allows("rack"));
        assertEquals(MetricTagPolicy.ALL, new MetricTagPolicy("exclude", List.of()));
        assertThrows(IllegalArgumentException.class, () -> new MetricTagPolicy("exclude", List.of("le")));
    }
}
