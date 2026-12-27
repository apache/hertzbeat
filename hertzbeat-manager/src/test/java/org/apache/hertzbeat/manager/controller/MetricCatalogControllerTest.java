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

package org.apache.hertzbeat.manager.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.usthe.sureness.subject.support.SurenessSubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.service.impl.MetricCatalogColumns;
import org.apache.hertzbeat.manager.service.MonitorMetricLayoutConflictException;
import org.apache.hertzbeat.manager.service.metrics.MetricCatalogUsage;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class MetricCatalogControllerTest {
    private final MetricCatalogColumns columns = mock();
    private final MetricCatalogUsage usage = mock();
    private final MetricCatalogColumnsController layouts = new MetricCatalogColumnsController(columns);
    private final MetricCatalogUsageController assets = new MetricCatalogUsageController(usage);

    @BeforeEach
    void bind() {
        SurenessContextHolder.bindSubject(new SurenessSubjectSum.Builder().setPrincipal("alice").setRoles(List.of("admin")).build());
        AuthTokenRequestContext.bindWorkspaceId("east");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("east");
    }

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
        SurenessContextHolder.unbindSubject();
    }

    @Test
    void bindsLayoutToAccountAndRejectsStaleWrites() {
        layouts.get();
        verify(columns).get("alice", "east");
        var draft = new MetricCatalogColumns.Document(null,
                new MetricCatalogColumns.Layout(List.of("metricName"), Map.of()));
        when(columns.save("alice", "east", draft)).thenThrow(new MonitorMetricLayoutConflictException());
        var conflict = assertThrows(ResponseStatusException.class, () -> layouts.save(draft));
        assertEquals(HttpStatus.CONFLICT, conflict.getStatusCode());
    }

    @Test
    void rejectsUnboundAndMismatchedWorkspacesBeforeReadingOrWriting() {
        AuthTokenRequestContext.bindWorkspaceId("west");
        assertThrows(ResponseStatusException.class, layouts::get);
        assertThrows(ResponseStatusException.class, () -> layouts.save(null));
        assertThrows(ResponseStatusException.class, () -> assets.references("latency", "alerts", 0));
        AuthTokenRequestContext.clear();
        assertThrows(ResponseStatusException.class, () -> assets.references("latency", "dashboards", 0));
        verifyNoInteractions(columns, usage);
    }

    @Test
    void validatesKindCursorAndNameBeforeDispatchingWorkspacePages() {
        assertThrows(ResponseStatusException.class, () -> assets.references("cpu", "unrecognized", 0));
        assertThrows(ResponseStatusException.class, () -> assets.references("cpu", "alerts", -1));
        assertThrows(ResponseStatusException.class, () -> assets.references("cpu + ram", "dashboards", 0));
        verifyNoInteractions(usage);
        assets.references("latency", "dashboards", 17);
        verify(usage).dashboards("east", "latency", 17);
        assets.references("cpu", "alerts", 0);
        verify(usage).rules("east", "cpu", 0);
    }
}
