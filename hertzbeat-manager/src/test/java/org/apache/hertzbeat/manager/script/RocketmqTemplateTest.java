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

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import java.io.InputStream;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.apache.hertzbeat.collector.util.CollectUtil;
import org.apache.hertzbeat.common.entity.job.Configmap;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * Each RocketMQ metric connects with its own client, so the access keys must reach every one of them.
 */
class RocketmqTemplateTest {

    @Test
    void accessKeysReachEveryMetric() throws Exception {
        for (Metrics metric : metrics("test-access-key", "test-secret-key")) {
            assertEquals("test-access-key", metric.getRocketmq().getAccessKey(), metric.getName());
            assertEquals("test-secret-key", metric.getRocketmq().getSecretKey(), metric.getName());
        }
    }

    @Test
    void noMetricUsesKeysWhenTheFormLeavesThemEmpty() throws Exception {
        for (Metrics metric : metrics(null, null)) {
            assertNull(metric.getRocketmq().getAccessKey(), metric.getName());
            assertNull(metric.getRocketmq().getSecretKey(), metric.getName());
        }
    }

    private List<Metrics> metrics(String accessKey, String secretKey) throws Exception {
        Job template;
        try (InputStream stream = getClass().getResourceAsStream("/define/app-rocketmq.yml")) {
            assertNotNull(stream);
            template = new Yaml().loadAs(stream, Job.class);
        }
        assertFalse(template.getMetrics().isEmpty());
        Map<String, Configmap> parameters = Stream.of(param("host", "127.0.0.1"), param("port", "9876"),
                        param("accessKey", accessKey), param("secretKey", secretKey))
                .collect(Collectors.toMap(Configmap::getKey, Function.identity()));
        Gson gson = new Gson();
        return template.getMetrics().stream().map(metric -> {
            JsonElement expanded = CollectUtil.replaceSmilingPlaceholder(gson.toJsonTree(metric), parameters);
            return gson.fromJson(expanded, Metrics.class);
        }).toList();
    }

    private static Configmap param(String key, String value) {
        return Configmap.builder().key(key).value(value).build();
    }
}
