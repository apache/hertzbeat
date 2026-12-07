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
import static org.junit.jupiter.api.Assertions.assertNotNull;

import java.io.InputStream;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.queue.impl.InMemoryCommonDataQueue;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.yaml.snakeyaml.Yaml;

/**
 * Keeps the HertzBeat self-monitoring templates in step with the /api/metrics response.
 */
class HertzbeatTemplateTest {

    @ParameterizedTest
    @ValueSource(strings = {"app-hertzbeat.yml", "app-hertzbeat_token.yml"})
    void innerQueueFieldsMatchMetricsApiKeys(String templateFile) throws Exception {
        Job template;
        try (InputStream stream = getClass().getResourceAsStream("/define/" + templateFile)) {
            assertNotNull(stream);
            template = new Yaml().loadAs(stream, Job.class);
        }
        Metrics innerQueue = template.getMetrics().stream()
                .filter(metrics -> "inner_queue".equals(metrics.getName()))
                .findFirst()
                .orElseThrow();
        assertEquals("/api/metrics", innerQueue.getHttp().getUrl());
        assertEquals("$.data", innerQueue.getHttp().getParseScript());

        // MetricsController returns these keys under $.data; responseTime is filled by the HTTP collector
        Set<String> expected = new TreeSet<>(new InMemoryCommonDataQueue().getQueueSizeMetricsInfo().keySet());
        expected.add("responseTime");
        Set<String> fields = innerQueue.getFields().stream()
                .map(Metrics.Field::getField)
                .collect(Collectors.toCollection(TreeSet::new));
        assertEquals(expected, fields);
    }
}
