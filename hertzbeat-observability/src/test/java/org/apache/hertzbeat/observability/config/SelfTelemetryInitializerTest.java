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

package org.apache.hertzbeat.observability.config;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.never;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeSqlQueryContent;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpMethod;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

class SelfTelemetryInitializerTest {
    private final GreptimeProperties external = new GreptimeProperties(true, "localhost:4001",
            "http://localhost:4000", "public", null, null, null);

    @Test
    void disabledSelfDoesNotTouchStorage() {
        RestTemplate client = mock(RestTemplate.class);
        SelfTelemetryProperties self = new SelfTelemetryProperties();
        try (GreptimeQueryGuard guard = guard()) {
            new SelfTelemetryInitializer(self, external, client, guard).initialize();
        }
        verifyNoInteractions(client);
        assertFalse(self.isReady());
    }

    @Test
    void missingDatabaseDoesNotCreateDatabaseOrUploadPipeline() {
        RestTemplate queryClient = mock(RestTemplate.class);
        RestTemplate initializationClient = mock(RestTemplate.class);
        when(queryClient.exchange(anyString(), eq(HttpMethod.POST), any(HttpEntity.class), eq(GreptimeSqlQueryContent.class)))
                .thenThrow(new RestClientException("Database not found"));
        SelfTelemetryProperties self = configured();
        try (GreptimeQueryGuard guard = guard()) {
            new SelfTelemetryInitializer(self, external, queryClient, guard).initialize();
        }
        verify(queryClient).exchange(eq("http://localhost:4000/v1/sql?db=hertzbeat_self"),
                eq(HttpMethod.POST), any(HttpEntity.class), eq(GreptimeSqlQueryContent.class));
        verifyNoInteractions(initializationClient);
        assertFalse(self.isReady());
    }

    @Test
    void equalDatabaseIsRejectedBeforeStorageAccess() {
        RestTemplate client = mock(RestTemplate.class);
        SelfTelemetryProperties self = configured();
        self.setDatabase("public");
        try (GreptimeQueryGuard guard = guard()) {
            new SelfTelemetryInitializer(self, external, client, guard).initialize();
        }
        verifyNoInteractions(client);
        assertFalse(self.isReady());
    }

    @Test
    void verifiesTheSelfDatabaseTraceModelBeforeEnablingItsExporter() {
        GreptimeSqlQueryExecutor executor = mock(GreptimeSqlQueryExecutor.class);
        when(executor.executeStrict(org.apache.hertzbeat.warehouse.db.GreptimeDbVersion.QUERY))
                .thenReturn(List.of(Map.of("server_version", "1.3.1")));
        when(executor.discoverTables()).thenReturn(List.of(Map.of("Tables", "hertzbeat_otlp_traces")));
        when(executor.executeStrict("SHOW CREATE TABLE hertzbeat_otlp_traces"))
                .thenReturn(List.of(Map.of("Create Table", "table_data_model = 'greptime_trace_v2'")), List.of());
        SelfTelemetryProperties self = configured();
        var initializer = initializer(self, executor, mock(RestTemplate.class));
        initializer.initialize();
        assertTrue(self.isReady());
        initializer.initialize();
        assertFalse(self.isReady());
        verify(executor, never()).executeMutationStrict(anyString());
    }

    private SelfTelemetryInitializer initializer(SelfTelemetryProperties self, GreptimeSqlQueryExecutor executor,
            RestTemplate client) {
        return new SelfTelemetryInitializer(self, external, client, null) {
            @Override
            GreptimeSqlQueryExecutor createExecutor(GreptimeProperties properties) {
                return executor;
            }
        };
    }

    private SelfTelemetryProperties configured() {
        SelfTelemetryProperties self = new SelfTelemetryProperties();
        self.setEnabled(true);
        self.setDatabase("hertzbeat_self");
        self.setWorkspaceId("workspace-one");
        return self;
    }

    private GreptimeQueryGuard guard() {
        return new GreptimeQueryGuard(1, Duration.ofSeconds(2), Duration.ZERO);
    }
}
