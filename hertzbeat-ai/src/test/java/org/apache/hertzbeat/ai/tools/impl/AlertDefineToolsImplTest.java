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

import java.util.List;
import org.apache.hertzbeat.alert.service.AlertDefineService;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.manager.service.AppService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;

/**
 * Verifies that the list_alert_rules tool forwards its filters to the alert define service.
 */
@ExtendWith(MockitoExtension.class)
class AlertDefineToolsImplTest {

    @Mock
    private AlertDefineService alertDefineService;

    @Mock
    private AppService appService;

    @InjectMocks
    private AlertDefineToolsImpl alertDefineTools;

    @Test
    void listAlertRulesPassesSearchAndFiltersToService() {
        AlertDefine rule = AlertDefine.builder()
                .id(7L)
                .name("CPU high")
                .expr("equals(__app__,\"linux\") && usage > 90")
                .type("realtime_metric")
                .times(3)
                .enable(true)
                .build();
        when(alertDefineService.getAlertDefines(isNull(), eq(List.of("cpu")), eq("linux"), eq(true),
                eq("gmtCreate"), eq("desc"), eq(0), eq(20)))
                .thenReturn(new PageImpl<>(List.of(rule)));

        String result = alertDefineTools.listAlertRules(" cpu ", "linux", true, 0, 20);

        assertTrue(result.contains("Found 1 alert rules (Total: 1)"));
        assertTrue(result.contains("Name: CPU high"));
        verify(alertDefineService).getAlertDefines(isNull(), eq(List.of("cpu")), eq("linux"), eq(true),
                eq("gmtCreate"), eq("desc"), eq(0), eq(20));
    }

    @Test
    void listAlertRulesUsesEmptySearchAndNullFiltersByDefault() {
        when(alertDefineService.getAlertDefines(isNull(), eq(List.of()), isNull(), isNull(),
                eq("gmtCreate"), eq("desc"), eq(0), eq(10)))
                .thenReturn(Page.empty());

        String result = alertDefineTools.listAlertRules(null, null, null, null, null);

        assertTrue(result.contains("No alert rules found matching the specified criteria."));
        verify(alertDefineService).getAlertDefines(isNull(), eq(List.of()), isNull(), isNull(),
                eq("gmtCreate"), eq("desc"), eq(0), eq(10));
    }
}