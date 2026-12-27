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

package org.apache.hertzbeat.manager.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.alert.notice.NoticeTemplateRenderer;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.common.util.ResourceBundleUtil;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.core.io.ClassPathResource;

/** Strict JSON contract for the packaged webhook preset. */
class WebhookPresetJsonTest {

    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS, DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY);
    private static final long TIME = 1_700_000_000_000L;

    @ParameterizedTest
    @CsvSource({"false,false,false", "false,false,true", "false,true,false", "false,true,true",
        "true,false,false", "true,false,true", "true,true,false", "true,true,true"})
    void includesOnlyAvailableTimesAndAnnotations(boolean active, boolean ended, boolean annotated) throws Exception {
        Map<String, String> annotations = annotated ? Map.of("summary", "Restored") : Map.of();
        SingleAlert member = SingleAlert.builder().startAt(TIME).activeAt(active ? TIME : 0L)
                .endAt(ended ? TIME : null).annotations(annotations).triggerTimes(1012).build();
        GroupAlert group = GroupAlert.builder().status(ended ? "resolved" : "firing").alerts(List.of(member)).build();

        JsonNode payload = render(group);
        JsonNode alert = payload.get("alerts").get(0);
        assertEquals(group.getStatus(), payload.get("status").textValue());
        assertTrue(alert.get("startAt").isTextual());
        assertEquals(active, alert.has("activeAt"));
        assertEquals(ended, alert.has("endAt"));
        assertEquals(annotated, alert.has("annotations"));
        assertEquals(1012, alert.get("triggerTimes").intValue());
        assertTrue(payload.get("commonAnnotations").isEmpty());
    }

    @Test
    void preservesNamesKeysValuesAndMultipleMembers() throws Exception {
        String key = "source\"\\\n\t";
        String value = "Billing \"West\"\\desk\r\n\t\b\f\u0001 / \u03a9";
        Map<String, String> labels = Map.of(key, value, "alertname", value);
        Map<String, String> annotations = Map.of(key, value, "summary", "ok");
        SingleAlert first = SingleAlert.builder().labels(labels).annotations(annotations).content(value).build();
        SingleAlert second = SingleAlert.builder().startAt(0L).activeAt(-1L).endAt(0L).build();
        GroupAlert group = GroupAlert.builder().status(value).commonLabels(labels).commonAnnotations(annotations)
                .alerts(List.of(first, second)).build();

        JsonNode payload = render(group);
        assertEquals(value, payload.get("status").textValue());
        assertEquals(value, payload.at("/commonLabels/alertName").textValue());
        assertEquals(JSON.valueToTree(annotations), payload.get("commonAnnotations"));
        JsonNode alerts = payload.get("alerts");
        assertEquals(2, alerts.size());
        assertEquals(JSON.valueToTree(labels), alerts.get(0).get("labels"));
        assertEquals(JSON.valueToTree(annotations), alerts.get(0).get("annotations"));
        assertEquals(value, alerts.get(0).get("content").textValue());
        assertFalse(alerts.get(0).has("startAt"));
        assertEquals(JSON.readTree("{\"index\":2,\"labels\":{},\"triggerTimes\":0}"), alerts.get(1));
    }

    private JsonNode render(GroupAlert group) throws Exception {
        String content = new ClassPathResource("templates/2-WebhookTemplate.txt").getContentAsString(StandardCharsets.UTF_8);
        String result = NoticeTemplateRenderer.renderContent(NoticeTemplate.builder().content(content).build(),
                group, null, ResourceBundleUtil.getBundle("alerter"));
        return JSON.readTree(result);
    }
}
