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

package org.apache.hertzbeat.manager.script;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.InputStream;
import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.collector.collect.ssh.SshCollectImpl;
import org.apache.hertzbeat.collector.dispatch.MetricsCollect;
import org.apache.hertzbeat.collector.timer.WheelTimerTask;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.timer.Timeout;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/**
 * Regression coverage for mapping nvidia-smi output to the NVIDIA basic metrics.
 */
class NvidiaTemplateTest {

    /**
     * Output of the template's nvidia-smi query with --format=csv,nounits for one GPU.
     */
    private static final String NVIDIA_SMI_OUTPUT = """
            index, name, utilization.gpu [%], utilization.memory [%], memory.total [MiB], memory.used [MiB], memory.free [MiB], temperature.gpu
            0, NVIDIA GeForce RTX 3090, 12, 3, 24576, 1024, 23552, 45
            """;

    private static final String SED_PIPELINE = "sed 's/ *, */,/g' | sed 's/ / /g' | sed 's/,/ /g'";

    @Test
    void basicMetricsMapEveryNvidiaSmiColumn() throws Exception {
        Job template;
        try (InputStream stream = getClass().getResourceAsStream("/define/app-nvidia.yml")) {
            assertNotNull(stream);
            template = new Yaml().loadAs(stream, Job.class);
        }
        Metrics basic = template.getMetrics().stream()
                .filter(metrics -> "basic".equals(metrics.getName()))
                .findFirst()
                .orElseThrow();
        assertTrue(basic.getSsh().getScript().endsWith(SED_PIPELINE));
        // the same rewrites as the sed pipeline: trim around commas, spaces to U+2002, commas to spaces
        String output = NVIDIA_SMI_OUTPUT.replaceAll(" *, *", ",").replace(" ", " ").replace(",", " ");

        CollectRep.MetricsData.Builder collectData = CollectRep.MetricsData.newBuilder();
        Method parseMultiRow = SshCollectImpl.class.getDeclaredMethod("parseResponseDataByMulti",
                String.class, List.class, CollectRep.MetricsData.Builder.class, Long.class);
        parseMultiRow.setAccessible(true);
        parseMultiRow.invoke(new SshCollectImpl(), output, basic.getAliasFields(), collectData, 0L);
        Timeout timeout = mock(Timeout.class);
        WheelTimerTask timerTask = mock(WheelTimerTask.class);
        when(timeout.task()).thenReturn(timerTask);
        when(timerTask.getJob()).thenReturn(Job.builder().build());
        new MetricsCollect(basic, timeout, null, "test", List.of()).calculateFields(basic, collectData);

        assertEquals(1, collectData.getValuesCount());
        Map<String, String> values = new HashMap<>();
        for (int i = 0; i < basic.getFields().size(); i++) {
            values.put(basic.getFields().get(i).getField(), collectData.getValues(0).getColumns(i));
        }
        values.forEach((field, value) -> assertNotEquals(CommonConstants.NULL_VALUE, value, field));
        assertEquals("0", values.get("index"));
        assertEquals(12.0, Double.parseDouble(values.get("utilization_gpu")));
        assertEquals(3.0, Double.parseDouble(values.get("utilization_memory")));
        assertEquals(24576.0, Double.parseDouble(values.get("memory_total")));
        assertEquals(1024.0, Double.parseDouble(values.get("memory_used")));
        assertEquals(23552.0, Double.parseDouble(values.get("memory_free")));
        assertEquals("45", values.get("temperature_gpu"));
    }
}
