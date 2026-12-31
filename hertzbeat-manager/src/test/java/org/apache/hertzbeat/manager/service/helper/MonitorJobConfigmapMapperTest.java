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

package org.apache.hertzbeat.manager.service.helper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Configmap;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.RuntimeParamDefine;
import org.apache.hertzbeat.common.entity.manager.Param;
import org.junit.jupiter.api.Test;

class MonitorJobConfigmapMapperTest {

    @Test
    void addsEveryDeclaredParamTheMonitorDoesNotCarry() {
        Job job = jobDeclaring(
                define("host", "host", null),
                define("timeout", "number", "6000"),
                define("successCode", "array", "200, 201"),
                define("url", "text", null));

        MonitorJobConfigmapMapper.apply(List.of(param("host", "127.0.0.1", CommonConstants.PARAM_TYPE_STRING)), job);

        Map<String, Configmap> configmap = byKey(job);
        assertEquals(4, configmap.size(), "every declared param must reach the collector");
        assertEquals("127.0.0.1", configmap.get("host").getValue());
        assertEquals("6000", configmap.get("timeout").getValue(), "a missing param takes its default value");
        assertEquals(CommonConstants.PARAM_TYPE_STRING, configmap.get("successCode").getType(),
                "a default is sent the way restart and re-dispatch always sent it");
        assertTrue(configmap.containsKey("url"), "a missing param without a default still resolves its placeholder");
        assertNull(configmap.get("url").getValue());
    }

    @Test
    void keepsTheMonitorValueOverTheTemplateDefault() {
        Job job = jobDeclaring(define("timeout", "number", "6000"));

        MonitorJobConfigmapMapper.apply(List.of(param("timeout", "3000", CommonConstants.PARAM_TYPE_NUMBER)), job);

        assertEquals(1, job.getConfigmap().size());
        assertEquals("3000", job.getConfigmap().get(0).getValue());
    }

    @Test
    void keepsParamTheMonitorLeftEmpty() {
        Job job = jobDeclaring(define("timeout", "number", "6000"));

        MonitorJobConfigmapMapper.apply(List.of(param("timeout", null, CommonConstants.PARAM_TYPE_NUMBER)), job);

        assertEquals(1, job.getConfigmap().size());
        assertNull(job.getConfigmap().get(0).getValue(), "an empty param must not be replaced by the default");
    }

    @Test
    void acceptsTemplateWithoutParams() {
        Job job = new Job();

        MonitorJobConfigmapMapper.apply(List.of(param("host", "127.0.0.1", CommonConstants.PARAM_TYPE_STRING)), job);

        assertEquals(1, job.getConfigmap().size());
    }

    private static Job jobDeclaring(RuntimeParamDefine... defines) {
        Job job = new Job();
        job.setParams(List.of(defines));
        return job;
    }

    private static RuntimeParamDefine define(String field, String type, String defaultValue) {
        RuntimeParamDefine define = new RuntimeParamDefine();
        define.setField(field);
        define.setType(type);
        define.setDefaultValue(defaultValue);
        return define;
    }

    private static Param param(String field, String value, byte type) {
        return Param.builder().field(field).paramValue(value).type(type).build();
    }

    private static Map<String, Configmap> byKey(Job job) {
        return job.getConfigmap().stream().collect(Collectors.toMap(Configmap::getKey, Function.identity()));
    }
}
