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

package org.apache.hertzbeat.manager.inspection.domain;

import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Decision.ALLOW;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.Decision.DENY;
import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class BrowserDomainPolicyStoreTest {
    @Test
    void persistsRulesAndRetainsMonotonicEpochAfterDeletingTheLastRule() throws Exception {
        var sql = database();
        var first = new BrowserDomainPolicyStore(sql);
        var partition = partition("workspace-a");
        assertEquals(0, first.read(partition).revision());
        var saved = first.replace(partition, 0, Map.of("https://login.example:443", ALLOW), "admin", 10);
        assertEquals(1, saved.revision());
        var recreated = new BrowserDomainPolicyStore(sql);
        assertEquals(saved, recreated.read(partition));
        var removed = recreated.replace(partition, 1, Map.of(), "admin", 11);
        assertEquals(2, removed.revision());
        assertTrue(removed.origins().isEmpty());
        assertEquals(1, sql.queryForObject("select count(*) from hzb_browser_domain_policy", Integer.class));
        assertEquals("BROWSER_DOMAIN_POLICY_CONFLICT", assertThrows(BrowserDomainPolicy.PolicyException.class,
                () -> first.replace(partition, 0, Map.of("https://login.example:443", ALLOW), "admin", 12)).getMessage());
        assertEquals(3, recreated.replace(partition, 2, Map.of("https://login.example:443", DENY), "admin", 13).revision());
    }

    @Test
    void partitionsAreExactAndDoNotDependOnDatabaseTextCollation() throws Exception {
        var store = new BrowserDomainPolicyStore(database());
        store.replace(partition("workspace-a"), 0, Map.of("https://login.example:443", DENY), "admin", 10);
        store.replace(partition("Workspace-a"), 0, Map.of("https://other.example:443", ALLOW), "admin", 10);
        assertEquals(0, store.read(partition("workspace-b")).revision());
        assertEquals(Map.of("https://login.example:443", DENY), store.read(partition("workspace-a")).origins());
        assertEquals(Map.of("https://other.example:443", ALLOW), store.read(partition("Workspace-a")).origins());
    }

    @Test
    void onlyOneConcurrentWriterCanConsumeTheRevision() throws Exception {
        var store = new BrowserDomainPolicyStore(database());
        Callable<Boolean> writer = () -> {
            try {
                store.replace(partition(""), 0, Map.of("https://login.example:443", DENY), "admin", 10);
                return true;
            } catch (BrowserDomainPolicy.PolicyException exception) {
                if (!"BROWSER_DOMAIN_POLICY_CONFLICT".equals(exception.getMessage())) throw exception;
                return false;
            }
        };
        try (var pool = Executors.newFixedThreadPool(2)) {
            var results = pool.invokeAll(java.util.List.of(writer, writer));
            assertEquals(1, results.stream().filter(result -> {
                try {
                    return result.get();
                } catch (Exception exception) {
                    throw failure("TEST_FAILED");
                }
            }).count());
        }
    }

    @Test
    void rejectsCorruptOrNonCanonicalStoredRulesWithoutExposingTheirContent() throws Exception {
        var sql = database();
        var store = new BrowserDomainPolicyStore(sql);
        store.replace(partition(""), 0, Map.of("https://login.example:443", ALLOW), "admin", 10);
        for (String invalid : java.util.List.of("{\"https://login.example/?secret=fixture\":\"ALLOW\"}",
                "{\"https://login.example:443\":\"DENY\",\"https://login.example:443\":\"ALLOW\"}",
                "{'https://login.example:443':'ALLOW'}", "{\"https://login.example:443\":true}",
                "{\"https://login.example:443\":\"UNKNOWN\"}", "{} {}", "null", "[]")) {
            sql.update("update hzb_browser_domain_policy set rules_json=?", invalid);
            assertEquals("BROWSER_DOMAIN_POLICY_CORRUPT", assertThrows(BrowserDomainPolicy.PolicyException.class,
                    () -> store.read(partition(""))).getMessage());
        }
        assertThrows(IllegalArgumentException.class,
                () -> store.replace(partition("new"), 0, Map.of("https://login.example/path", ALLOW), "admin", 10));
    }

    @Test
    void publicB200SchemaCreatesUsablePolicyTable() throws Exception {
        var store = new BrowserDomainPolicyStore(database());
        assertEquals(1, store.replace(partition(""), 0, Map.of("https://login.example:443", DENY), "admin", 10).revision());
        assertEquals(DENY, store.read(partition("")).origins().get("https://login.example:443"));
    }

    static JdbcTemplate database() {
        return new JdbcTemplate(PublicB200Schema.fresh("domain"));
    }

    private static BrowserDomainPolicy.Partition partition(String workspace) {
        return new BrowserDomainPolicy.Partition(workspace, org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE);
    }
}
