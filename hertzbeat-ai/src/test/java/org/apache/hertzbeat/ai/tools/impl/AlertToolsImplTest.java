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

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.apache.hertzbeat.alert.service.AlertService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;

/**
 * Verifies that the alert query tool maps status "all" to the service's no-filter value.
 */
@ExtendWith(MockitoExtension.class)
class AlertToolsImplTest {

    @Mock
    private AlertService alertService;

    @InjectMocks
    private AlertToolsImpl alertTools;

    @Test
    void queryAlertsTreatsAllStatusAsNoFilterForSingleAndGroupAlerts() {
        when(alertService.getSingleAlerts(isNull(), isNull(), isNull(), eq("startAt"), eq("desc"), eq(0), eq(10)))
                .thenReturn(Page.empty());
        when(alertService.getGroupAlerts(isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(),
                eq("startAt"), eq("desc"), eq(0), eq(10)))
                .thenReturn(Page.empty());

        String result = alertTools.queryAlerts("both", "all", null, null, null, null, null);

        assertTrue(result.contains("Found 0 single alerts (Total: 0):"));
        assertTrue(result.contains("Found 0 group alerts (Total: 0):"));
        verify(alertService).getSingleAlerts(isNull(), isNull(), isNull(), eq("startAt"), eq("desc"), eq(0), eq(10));
        verify(alertService).getGroupAlerts(isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(),
                eq("startAt"), eq("desc"), eq(0), eq(10));
    }

    @Test
    void queryAlertsKeepsExplicitStatusAndDefaultsMissingStatusToNoFilter() {
        when(alertService.getSingleAlerts(isNull(), eq("firing"), isNull(), eq("startAt"), eq("desc"), eq(0), eq(10)))
                .thenReturn(Page.empty());
        when(alertService.getGroupAlerts(isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(),
                eq("startAt"), eq("desc"), eq(0), eq(20)))
                .thenReturn(Page.empty());

        alertTools.queryAlerts("single", "firing", null, null, null, null, null);
        alertTools.queryAlerts("group", null, null, null, null, null, 20);

        verify(alertService).getSingleAlerts(isNull(), eq("firing"), isNull(), eq("startAt"), eq("desc"), eq(0), eq(10));
        verify(alertService).getGroupAlerts(isNull(), isNull(), isNull(), isNull(), isNull(), isNull(), isNull(),
                eq("startAt"), eq("desc"), eq(0), eq(20));
    }
}