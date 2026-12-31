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
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.alert.service.AlertDefineService;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.util.JexlExpressionRunner;
import org.apache.hertzbeat.manager.pojo.dto.Hierarchy;
import org.apache.hertzbeat.manager.service.AppService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Tests for {@link AlertDefineToolsImpl}.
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
    void createAlertRuleShouldGroupOrFieldConditionsToPreserveAppAndMetricsScope() {
        Hierarchy heapField = new Hierarchy(
                "field", "heap_memory_used", "Heap Memory Used", true, null, null, null, List.of());
        Hierarchy factorField = new Hierarchy(
                "field", "some_factor", "Some Factor", true, null, null, null, List.of());
        Hierarchy metric = new Hierarchy(
                "metrics", "server", "Server", true, null, null, null, List.of(heapField, factorField));
        Hierarchy app = new Hierarchy(
                "app", "hbase_master", "HBase Master", true, null, null, null, List.of(metric));
        when(appService.getAppHierarchy("hbase_master", "en-US")).thenReturn(List.of(app));

        alertDefineTools.createAlertRule(
                "hbase-memory",
                "hbase_master",
                "server",
                "heap_memory_used > 80 or some_factor < 100",
                "realtime",
                null,
                3,
                0,
                null,
                null,
                null,
                null,
                null,
                true);

        ArgumentCaptor<AlertDefine> captor = ArgumentCaptor.forClass(AlertDefine.class);
        verify(alertDefineService).addAlertDefine(captor.capture());
        String expr = captor.getValue().getExpr();

        assertEquals(
                Boolean.FALSE,
                JexlExpressionRunner.evaluate(
                        expr,
                        Map.of(
                                "__app__", "linux",
                                "__metrics__", "cpu",
                                "heap_memory_used", 10,
                                "some_factor", 50)));
        assertEquals(
                Boolean.TRUE,
                JexlExpressionRunner.evaluate(
                        expr,
                        Map.of(
                                "__app__", "hbase_master",
                                "__metrics__", "server",
                                "heap_memory_used", 10,
                                "some_factor", 50)));
    }
}
