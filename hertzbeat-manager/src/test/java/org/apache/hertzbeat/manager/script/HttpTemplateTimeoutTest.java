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

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

/**
 * Templates exposing a timeout param must pass it to every HTTP metric, otherwise the param silently has no effect.
 */
class HttpTemplateTimeoutTest {

    private static final String TIMEOUT_PLACEHOLDER = "^_^timeout^_^";

    @Test
    void declaredTimeoutParamIsPassedToEveryHttpMetric() throws Exception {
        List<Path> templates;
        try (Stream<Path> files = Files.list(Path.of(getClass().getResource("/define").toURI()))) {
            templates = files.filter(path -> path.toString().endsWith(".yml")).sorted().toList();
        }
        assertFalse(templates.isEmpty());

        List<String> violations = new ArrayList<>();
        for (Path path : templates) {
            Job template;
            try (InputStream stream = Files.newInputStream(path)) {
                template = new Yaml().loadAs(stream, Job.class);
            }
            if (template.getParams() == null || template.getMetrics() == null
                    || template.getParams().stream().noneMatch(param -> "timeout".equals(param.getField()))) {
                continue;
            }
            for (Metrics metric : template.getMetrics()) {
                if (metric.getHttp() != null && !TIMEOUT_PLACEHOLDER.equals(metric.getHttp().getTimeout())) {
                    violations.add(path.getFileName() + ":" + metric.getName());
                }
            }
        }
        assertEquals(List.of(), violations);
    }
}
