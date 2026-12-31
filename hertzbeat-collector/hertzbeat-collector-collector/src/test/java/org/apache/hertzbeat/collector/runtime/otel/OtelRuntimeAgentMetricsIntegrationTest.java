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

package org.apache.hertzbeat.collector.runtime.otel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.Metric;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;

@EnabledIfEnvironmentVariable(named = "HERTZBEAT_OTEL_RUNTIME_BINARY", matches = ".+")
class OtelRuntimeAgentMetricsIntegrationTest {

    @Test
    void forwardsLocalAgentSeriesThroughTheManagedMetricsPipeline(@TempDir Path home) throws Exception {
        try (var capture = new OtelRuntimeTestSupport.OtlpCapture()) {
            capture.start();
            OtelRuntimeProperties properties;
            try (var reservation = new ServerSocket()) {
                reservation.bind(new InetSocketAddress("127.0.0.1", 0));
                properties = OtelRuntimeTestSupport.properties(home, System.getenv("HERTZBEAT_OTEL_RUNTIME_BINARY"),
                        capture.port(), "agent-metrics");
                properties.setDatadogMetricsPort(reservation.getLocalPort());
            }
            properties.setHostMetricsEnabled(false);
            properties.setResourceDetectors(Set.of());
            try (var supervisor = OtelRuntimeTestSupport.supervisor(properties)) {
                supervisor.start();
                assertEquals(OtelRuntimeState.RUNNING, supervisor.snapshot().state());
                long now = Instant.now().getEpochSecond();
                var body = """
                        {"series":[
                          {"metric":"shop.checkout.rate","type":"rate","interval":10,"points":[[%d,0.6]],"tags":["team:shop"]},
                          {"metric":"shop.checkout.count","type":"count","interval":20,"points":[[%d,7]],"tags":["team:shop"]},
                          {"metric":"shop.checkout.gauge","type":"gauge","interval":5,"points":[[%d,42]],"tags":["team:shop"]}
                        ]}
                        """.formatted(now, now, now);
                var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + properties.getDatadogMetricsPort() + "/api/v1/series"))
                        .timeout(Duration.ofSeconds(5)).header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(body)).build();
                try (var client = HttpClient.newHttpClient()) {
                    assertEquals(202, client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode());
                }
                OtelRuntimeTestSupport.await(() -> capture.contains("shop.checkout.rate") && capture.contains("shop.checkout.count")
                        && capture.contains("shop.checkout.gauge"), Duration.ofSeconds(20));
                var seen = new HashMap<String, Metric>();
                for (var bytes : capture.bodies("metrics")) {
                    for (var resource : ExportMetricsServiceRequest.parseFrom(bytes).getResourceMetricsList()) {
                        for (var scope : resource.getScopeMetricsList()) {
                            for (var metric : scope.getMetricsList()) {
                                if (metric.getName().startsWith("shop.checkout.")) {
                                    var attributes = resource.getResource().getAttributesList();
                                    assertEquals(properties.getWorkspaceId(), attribute(attributes, "hertzbeat.workspace_id"));
                                    assertEquals(properties.getCollectorId(), attribute(attributes, "hertzbeat.collector.id"));
                                    seen.put(metric.getName(), metric);
                                }
                            }
                        }
                    }
                }
                assertEquals(Set.of("shop.checkout.rate", "shop.checkout.count", "shop.checkout.gauge"), seen.keySet());
                assertSample(seen.get("shop.checkout.rate"), 6, "rate/10");
                assertSample(seen.get("shop.checkout.count"), 7, "count/20");
                assertSample(seen.get("shop.checkout.gauge"), 42, "gauge/5");
            }
        }
    }

    private static void assertSample(Metric metric, double value, String submission) {
        boolean gauge = submission.startsWith("gauge/");
        assertEquals(gauge, metric.hasGauge());
        if (!gauge) {
            assertEquals(AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA, metric.getSum().getAggregationTemporality());
        }
        var points = gauge ? metric.getGauge().getDataPointsList() : metric.getSum().getDataPointsList();
        assertEquals(1, points.size());
        var point = points.getFirst();
        assertTrue(point.hasAsDouble());
        assertEquals(value, point.getAsDouble(), 0.000001);
        assertEquals(submission, attribute(point.getAttributesList(), "hertzbeat_metric_submission"));
        assertEquals("shop", attribute(point.getAttributesList(), "team"));
    }

    private static String attribute(List<KeyValue> attributes, String key) {
        return attributes.stream().filter(pair -> key.equals(pair.getKey())).findFirst().orElseThrow().getValue().getStringValue();
    }
}
