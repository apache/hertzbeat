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

package org.apache.hertzbeat.ai.tools.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.usthe.sureness.subject.SubjectSum;
import java.util.List;
import java.util.Optional;
import org.apache.hertzbeat.ai.config.McpContextHolder;
import org.apache.hertzbeat.ai.dao.ChatConversationDao;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.service.AppService;
import org.apache.hertzbeat.manager.service.MonitorService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

/**
 * Verifies that protected monitor creation cannot load another user's
 * conversation credentials.
 */
@ExtendWith(MockitoExtension.class)
class MonitorToolsImplTest {

    @Mock
    private MonitorService monitorService;

    @Mock
    private AppService appService;

    @Mock
    private ChatConversationDao conversationDao;

    @InjectMocks
    private MonitorToolsImpl monitorTools;

    @AfterEach
    void clearContext() {
        McpContextHolder.clear();
    }

    @Test
    void protectedAddShouldRejectConversationOutsideCurrentCreator() {
        SubjectSum subject = mock(SubjectSum.class);
        when(subject.getPrincipal()).thenReturn("alice");
        McpContextHolder.setSubject(subject);
        when(conversationDao.findByIdAndCreator(10L, "alice")).thenReturn(Optional.empty());

        String result = monitorTools.addMonitorProtected(
                10L, "database", "mysql", 60, "{\"host\":\"db.local\"}", null);

        assertEquals("Error: Conversation not found or inaccessible", result);
        verify(conversationDao).findByIdAndCreator(10L, "alice");
        verifyNoInteractions(monitorService);
    }

    @Test
    void queryMonitorsWithStatsShouldPropagateIdsFilter() {
        List<Long> ids = List.of(1L, 2L, 3L);
        Monitor m1 = Monitor.builder().id(1L).name("web-1").app("linux").instance("10.0.0.1").status((byte) 1).build();
        Monitor m2 = Monitor.builder().id(2L).name("web-2").app("linux").instance("10.0.0.2").status((byte) 1).build();
        Monitor m3 = Monitor.builder().id(3L).name("web-3").app("linux").instance("10.0.0.3").status((byte) 2).build();
        Page<Monitor> page = new PageImpl<>(List.of(m1, m2, m3), PageRequest.of(0, 20), 3);

        when(monitorService.getMonitors(ids, "linux", "web", (byte) 9, "gmtCreate", "desc", 0, 20, "env:prod"))
                .thenReturn(page);
        when(monitorService.getMonitors(ids, "linux", "web", (byte) 1, "id", "asc", 0, 1, "env:prod"))
                .thenReturn(new PageImpl<>(List.of(m1), PageRequest.of(0, 1), 2));
        when(monitorService.getMonitors(ids, "linux", "web", (byte) 2, "id", "asc", 0, 1, "env:prod"))
                .thenReturn(new PageImpl<>(List.of(m3), PageRequest.of(0, 1), 1));
        when(monitorService.getMonitors(ids, "linux", "web", (byte) 3, "id", "asc", 0, 1, "env:prod"))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 1), 0));
        when(monitorService.getMonitors(ids, "linux", "web", (byte) 0, "id", "asc", 0, 1, "env:prod"))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 1), 0));

        String result = monitorTools.queryMonitors(
                ids, "linux", (byte) 9, "web", "env:prod", "gmtCreate", "desc", 0, 20, true);

        assertTrue(result.contains("- Online: 2\n"));
        assertTrue(result.contains("- Offline: 1\n"));
        assertTrue(result.contains("- Unreachable: 0\n"));
        assertTrue(result.contains("- Paused: 0\n"));
        assertTrue(result.contains("- Health Rate: 66.7%\n"));
        assertTrue(result.contains("Query Results: 3 monitors (Total: 3)"));

        verify(monitorService).getMonitors(ids, "linux", "web", (byte) 1, "id", "asc", 0, 1, "env:prod");
        verify(monitorService).getMonitors(ids, "linux", "web", (byte) 2, "id", "asc", 0, 1, "env:prod");
        verify(monitorService).getMonitors(ids, "linux", "web", (byte) 3, "id", "asc", 0, 1, "env:prod");
        verify(monitorService).getMonitors(ids, "linux", "web", (byte) 0, "id", "asc", 0, 1, "env:prod");
    }

    @Test
    void queryMonitorsWithStatsAndNullIdsShouldQueryAllMatchingMonitors() {
        Monitor m1 = Monitor.builder().id(1L).name("db-1").app("mysql").instance("10.0.0.10").status((byte) 1).build();
        Page<Monitor> page = new PageImpl<>(List.of(m1), PageRequest.of(0, 20), 1);

        when(monitorService.getMonitors(null, "mysql", null, null, null, null, 0, 20, null))
                .thenReturn(page);
        when(monitorService.getMonitors(null, "mysql", null, (byte) 1, "id", "asc", 0, 1, null))
                .thenReturn(new PageImpl<>(List.of(m1), PageRequest.of(0, 1), 1));
        when(monitorService.getMonitors(null, "mysql", null, (byte) 2, "id", "asc", 0, 1, null))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 1), 0));
        when(monitorService.getMonitors(null, "mysql", null, (byte) 3, "id", "asc", 0, 1, null))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 1), 0));
        when(monitorService.getMonitors(null, "mysql", null, (byte) 0, "id", "asc", 0, 1, null))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 1), 0));

        String result = monitorTools.queryMonitors(
                null, "mysql", null, null, null, null, null, null, null, true);

        assertTrue(result.contains("- Online: 1\n"));
        assertTrue(result.contains("- Health Rate: 100.0%\n"));
    }

    @Test
    void queryMonitorsWithStatsAndEmptyResultsShouldOmitHealthRate() {
        List<Long> ids = List.of(999L);
        Page<Monitor> emptyPage = new PageImpl<>(List.of(), PageRequest.of(0, 20), 0);

        when(monitorService.getMonitors(ids, null, null, (byte) 9, null, null, 0, 20, null))
                .thenReturn(emptyPage);
        when(monitorService.getMonitors(ids, null, null, (byte) 1, "id", "asc", 0, 1, null))
                .thenReturn(emptyPage);
        when(monitorService.getMonitors(ids, null, null, (byte) 2, "id", "asc", 0, 1, null))
                .thenReturn(emptyPage);
        when(monitorService.getMonitors(ids, null, null, (byte) 3, "id", "asc", 0, 1, null))
                .thenReturn(emptyPage);
        when(monitorService.getMonitors(ids, null, null, (byte) 0, "id", "asc", 0, 1, null))
                .thenReturn(emptyPage);

        String result = monitorTools.queryMonitors(
                ids, null, (byte) 9, null, null, null, null, 0, 20, true);

        assertTrue(result.contains("- Online: 0\n"));
        assertFalse(result.contains("Health Rate:"));
        assertTrue(result.contains("No monitors found matching the specified criteria."));
    }

    @Test
    void queryMonitorsWithoutStatsShouldNotRunStatusCountQueries() {
        List<Long> ids = List.of(1L);
        Monitor m1 = Monitor.builder().id(1L).name("web-1").app("linux").instance("10.0.0.1").status((byte) 1).build();
        Page<Monitor> page = new PageImpl<>(List.of(m1), PageRequest.of(0, 20), 1);

        when(monitorService.getMonitors(ids, null, null, null, null, null, 0, 20, null))
                .thenReturn(page);

        String result = monitorTools.queryMonitors(
                ids, null, null, null, null, null, null, 0, 20, false);

        assertFalse(result.contains("STATUS OVERVIEW:"));
        assertTrue(result.contains("Query Results: 1 monitors (Total: 1)"));
        verify(monitorService).getMonitors(ids, null, null, null, null, null, 0, 20, null);
        verifyNoMoreInteractions(monitorService);
    }
}
