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

package org.apache.hertzbeat.manager.inspection;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.apache.hertzbeat.manager.dao.BrowserInspectionPlanRunDao;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.web.server.ResponseStatusException;

class BrowserInspectionPlanExecutionServiceTest {
    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void rejectsLegacyExecutionRegardlessOfGraphFlag(boolean enabled) {
        var plans = mock(BrowserInspectionPlanService.class);
        var runs = mock(BrowserInspectionPlanRunDao.class);
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("test",
                    Map.of("hertzbeat.inspection.graph.enabled", enabled)));
            context.registerBean(BrowserInspectionPlanService.class, () -> plans);
            context.registerBean(BrowserInspectionPlanRunDao.class, () -> runs);
            context.register(BrowserInspectionPlanExecutionService.class);
            context.refresh();
            var service = context.getBean(BrowserInspectionPlanExecutionService.class);
            var error = assertThrows(ResponseStatusException.class, () -> service.execute(41L, 1));
            assertEquals(410, error.getStatusCode().value());
            assertEquals("LEGACY_INSPECTION_READ_ONLY", error.getReason());
            assertEquals(410, assertThrows(ResponseStatusException.class, () -> service.cancel(41L)).getStatusCode().value());
            verifyNoInteractions(plans, runs);
        }
    }

    @Test
    void retainsFrozenHistoryReadsAndRejectsCrossPlanLookup() {
        var plans = mock(BrowserInspectionPlanService.class);
        var runs = mock(BrowserInspectionPlanRunDao.class);
        var historical = mock(BrowserInspectionPlanRun.class);
        when(historical.getPlanId()).thenReturn(41L);
        when(runs.findTop50ByPlanIdOrderByStartedAtDesc(41L)).thenReturn(List.of(historical));
        when(runs.findById("historical-run")).thenReturn(Optional.of(historical));
        var service = new BrowserInspectionPlanExecutionService(plans, runs);
        assertEquals(List.of(historical), service.list(41L));
        assertSame(historical, service.requireRun(41L, "historical-run"));
        assertEquals(404, assertThrows(ResponseStatusException.class,
                () -> service.requireRun(42L, "historical-run")).getStatusCode().value());
        org.mockito.Mockito.verify(runs).findTop50ByPlanIdOrderByStartedAtDesc(41L);
        org.mockito.Mockito.verify(runs, org.mockito.Mockito.times(2)).findById("historical-run");
        verifyNoMoreInteractions(runs);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void rejectsLegacySaveBeforeValidationOrPersistence(boolean enabled) {
        var dao = mock(org.apache.hertzbeat.manager.dao.BrowserInspectionPlanDao.class);
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("test",
                    Map.of("hertzbeat.inspection.graph.enabled", enabled)));
            context.registerBean(org.apache.hertzbeat.manager.dao.BrowserInspectionPlanDao.class, () -> dao);
            context.register(BrowserInspectionPlanService.class);
            context.refresh();
            var service = context.getBean(BrowserInspectionPlanService.class);
            var error = assertThrows(ResponseStatusException.class, () -> service.save(null, null));
            assertEquals(410, error.getStatusCode().value());
            assertEquals("LEGACY_INSPECTION_READ_ONLY", error.getReason());
            verifyNoInteractions(dao);
        }
    }
}
