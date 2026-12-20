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

package org.apache.hertzbeat.observability.logs.metrics;

import com.google.protobuf.InvalidProtocolBufferException;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceResponse;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;

/** Rewrites the same Prometheus-compatible gauge point when a late event updates a bucket. */
@Component
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
class LogMetricWriter {
    private final RestTemplate client;
    private final GreptimeProperties greptime;

    LogMetricWriter(GreptimeProperties greptime) {
        this.greptime = greptime;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(5));
        client = new RestTemplate(factory);
    }

    void write(String workspace, long bucket, Map<String, String> labels, Map<String, Double> values) {
        var point = NumberDataPoint.newBuilder().setTimeUnixNano(bucket * 1_000_000);
        point.addAttributes(tag("hertzbeat_workspace_id", workspace));
        labels.forEach((key, value) -> point.addAttributes(tag(key, value)));
        var scope = ScopeMetrics.newBuilder();
        values.forEach((name, value) -> scope.addMetrics(Metric.newBuilder().setName(name)
                .setGauge(Gauge.newBuilder().addDataPoints(point.setAsDouble(value)))));
        var request = ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder().addScopeMetrics(scope)).build();
        var headers = new HttpHeaders();
        var proto = MediaType.parseMediaType("application/x-protobuf");
        headers.setContentType(proto);
        headers.setAccept(List.of(proto));
        headers.set("X-Greptime-DB-Name", greptime.database());
        if (StringUtils.hasText(greptime.username()) && StringUtils.hasText(greptime.password())) {
            headers.setBasicAuth(greptime.username(), greptime.password(), StandardCharsets.UTF_8);
        }
        var ack = client.postForEntity(greptime.httpEndpoint().replaceAll("/+$", "") + "/v1/otlp/v1/metrics",
                new HttpEntity<>(request.toByteArray(), headers), byte[].class);
        try {
            if (!ack.getStatusCode().is2xxSuccessful() || ack.getBody() != null
                    && ExportMetricsServiceResponse.parseFrom(ack.getBody()).getPartialSuccess().getRejectedDataPoints() != 0) {
                throw new IllegalStateException("Log metric point rejected");
            }
        } catch (InvalidProtocolBufferException ex) {
            throw new IllegalStateException("Malformed log metric acknowledgement", ex);
        }
    }

    private static KeyValue tag(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }
}
