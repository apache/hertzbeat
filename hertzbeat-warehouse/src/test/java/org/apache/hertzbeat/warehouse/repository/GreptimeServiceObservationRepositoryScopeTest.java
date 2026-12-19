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

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.LOG_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;

class GreptimeServiceObservationRepositoryScopeTest {
    private static final String NAMESPACE =
            "json_get_string(resource_attributes, '$[\"service.namespace\"]')";
    private static final String ENVIRONMENT =
            "json_get_string(resource_attributes, '$[\"deployment.environment.name\"]')";

    @Test
    void logicalSelectionCanFilterOneEnvironmentWithoutDroppingItsLogicalIdentity() {
        var sql = sql(new Scope("team-a", 1_000, 61_000, null, "stage", "checkout", "shop",
                Scope.Selection.LOGICAL));

        assertTrue(sql.contains("service_name = 'checkout'"));
        assertTrue(sql.contains("COALESCE(" + NAMESPACE + ", '') = 'shop'"));
        assertTrue(sql.contains("COALESCE(" + ENVIRONMENT + ", '') = 'stage'"));
    }

    @Test
    void logicalSelectionWithoutEnvironmentReturnsAllEnvironments() {
        var sql = sql(new Scope("team-a", 1_000, 61_000, null, null, "checkout", "shop",
                Scope.Selection.LOGICAL));

        assertTrue(sql.contains("service_name = 'checkout'"));
        assertTrue(sql.contains("COALESCE(" + NAMESPACE + ", '') = 'shop'"));
        assertFalse(sql.contains("COALESCE(" + ENVIRONMENT + ", '') = ''"));
        assertTrue(sql.contains("GROUP BY name, ns, env"));
    }

    @Test
    void deploymentSelectionTreatsOmittedNamespaceAndEnvironmentAsUnset() {
        var sql = sql(new Scope("team-a", 1_000, 61_000, null, null, "checkout", null,
                Scope.Selection.DEPLOYMENT));

        assertTrue(sql.contains("service_name = 'checkout'"));
        assertTrue(sql.contains("COALESCE(" + NAMESPACE + ", '') = ''"));
        assertTrue(sql.contains("COALESCE(" + ENVIRONMENT + ", '') = ''"));
    }

    private String sql(Scope scope) {
        var executor = mock(GreptimeSqlQueryExecutor.class);
        var statements = new ArrayList<String>();
        when(executor.executeStrict(anyString())).thenAnswer(invocation -> {
            String statement = invocation.getArgument(0);
            if (statement.contains("information_schema.columns")) {
                return List.of(
                        Map.of("table_name", TRACE_TABLE_NAME, "column_name", "service_name"),
                        Map.of("table_name", TRACE_TABLE_NAME, "column_name", "resource_attributes"),
                        Map.of("table_name", LOG_TABLE_NAME, "column_name", "resource_attributes"),
                        Map.of("table_name", LOG_TABLE_NAME, "column_name", "event_name"));
            }
            statements.add(statement);
            return List.of();
        });

        new GreptimeServiceObservationRepository(executor).find(scope, 10);

        return statements.stream().filter(statement -> statement.contains("GROUP BY name, ns, env"))
                .findFirst().orElseThrow();
    }
}
