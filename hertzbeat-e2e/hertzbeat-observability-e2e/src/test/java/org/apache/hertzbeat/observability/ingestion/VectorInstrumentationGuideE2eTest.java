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

package org.apache.hertzbeat.observability.ingestion;

import static org.assertj.core.api.Assertions.assertThat;

import org.apache.hertzbeat.observability.fixture.VectorE2eContainer;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers(disabledWithoutDocker = true)
class VectorInstrumentationGuideE2eTest {

    @Test
    void generatedTransformUsesEventTimeAndOnlyDefaultsMissingTimes() {
        var service = new ServiceIdentity("checkout", "shop", "staging", "worker-1", "/orders/{id}");
        var context = new GuideContext("http://127.0.0.1:4318", "http/protobuf", service, Authentication.NONE);
        String template = InstrumentationSourceGuideV2Registry.official().render("vector", context).stream()
                .filter(block -> "configure_source".equals(block.id()))
                .findFirst().orElseThrow().content();
        String configuration = template + """

                tests:
                  - name: archived event
                    inputs:
                      - insert_at: to_otlp_resource_logs
                        type: log
                        log_fields:
                          timestamp: "2025-01-01T00:00:00Z"
                          message: "archived"
                    outputs:
                      - extract_from: to_otlp_resource_logs
                        conditions:
                          - type: vrl
                            source: |
                              .resourceLogs[0].scopeLogs[0].logRecords[0].timeUnixNano == 1735689600000000000
                  - name: missing timestamp
                    inputs:
                      - insert_at: to_otlp_resource_logs
                        type: log
                        log_fields:
                          message: "live"
                    outputs:
                      - extract_from: to_otlp_resource_logs
                        conditions:
                          - type: vrl
                            source: |
                              stamp = to_int!(.resourceLogs[0].scopeLogs[0].logRecords[0].timeUnixNano)
                              abs(to_unix_timestamp!(now(), unit: "nanoseconds") - stamp) < 30000000000
                """;
        try (var vector = VectorE2eContainer.configurationTest(configuration)) {
            vector.start();
            assertThat(vector.getLogs()).contains("archived event", "missing timestamp");
        }
    }
}
