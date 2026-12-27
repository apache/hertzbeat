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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import com.google.protobuf.InvalidProtocolBufferException;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.service.OtlpSignalStorage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.http.HttpStatusCode;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

/** GreptimeDB storage implementation for validated OTLP protobuf requests. */
@Slf4j
@Service
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeOtlpSignalStorage implements OtlpSignalStorage {

    private static final MediaType PROTOBUF = MediaType.parseMediaType("application/x-protobuf");
    private static final String GREPTIME_DATABASE_HEADER = "X-Greptime-DB-Name";
    private static final String GREPTIME_TRACE_TABLE_HEADER = "X-Greptime-Trace-Table-Name";
    private static final String GREPTIME_PIPELINE_HEADER = "X-Greptime-Pipeline-Name";
    private static final String GREPTIME_LOG_TABLE_HEADER = "X-Greptime-Log-Table-Name";
    private static final String GREPTIME_PROMOTE_RESOURCE_HEADER =
            "X-Greptime-OTLP-Metric-Promote-Resource-Attrs";
    private static final String PROMOTED_RESOURCE_ATTRIBUTES = String.join(";", List.of(
            "service.name", "service.namespace", "service.version", "deployment.environment.name",
            "host.name", "k8s.namespace.name", "k8s.pod.name", "hertzbeat.workspace_id"));
    private static final Set<String> SIGNALS = Set.of("metrics", "logs", "traces");
    /**
     * 4xx codes that still mean "come back later" rather than "this payload is wrong", so the
     * batch must keep its retryable semantics instead of being dropped by the exporter.
     */
    private static final Set<Integer> RETRYABLE_CLIENT_ERRORS = Set.of(408, 425, 429);
    /** Upper bound on how much of a GreptimeDB error body travels back to the exporter. */
    private static final int MAX_REJECTION_DETAIL_LENGTH = 200;

    private final GreptimeProperties greptimeProperties;
    private final RestTemplate restTemplate;

    public GreptimeOtlpSignalStorage(GreptimeProperties greptimeProperties,
                                     @Qualifier(WarehouseConstants.GREPTIME_WRITE_REST_TEMPLATE)
                                     RestTemplate restTemplate) {
        this.greptimeProperties = greptimeProperties;
        this.restTemplate = restTemplate;
    }

    @Override
    public byte[] writeProtobuf(String signal, byte[] content) {
        String normalizedSignal = normalizeSignal(signal);
        HttpHeaders headers = greptimeHeaders(normalizedSignal);
        ResponseEntity<byte[]> response;
        try {
            response = restTemplate.exchange(
                    endpoint(greptimeProperties.httpEndpoint(), "/v1/otlp/v1/" + normalizedSignal),
                    HttpMethod.POST,
                    new HttpEntity<>(content == null ? new byte[0] : content, headers),
                    byte[].class);
        } catch (HttpClientErrorException exception) {
            if (isRetryable(exception.getStatusCode())) {
                // Let it stay a RestClientException so the ingestion boundary answers with a retryable
                // 503 and the exporter replays the batch instead of discarding it.
                throw exception;
            }
            // Any other 4xx means the payload itself was rejected: surface it as a client error instead of
            // a retryable storage failure so exporters stop retrying a request that can never succeed.
            // The full body only goes to the log; the exporter gets a bounded excerpt.
            log.warn("GreptimeDB rejected OTLP {} with {}: {}", normalizedSignal,
                    exception.getStatusCode().value(), exception.getResponseBodyAsString(StandardCharsets.UTF_8));
            throw new IllegalArgumentException(rejectionMessage(normalizedSignal, exception), exception);
        }
        if (!response.getStatusCode().is2xxSuccessful()) {
            throw new RestClientException("GreptimeDB returned unexpected OTLP " + normalizedSignal
                    + " status " + response.getStatusCode().value());
        }
        // 3xx, 5xx, and transport failures remain RestClientException and keep their retryable semantics.
        return response.getBody() == null ? new byte[0] : response.getBody();
    }

    /** Internal queue writes have no OTLP client to inspect a partial-success response. */
    void writeLogEntries(List<LogEntry> entries) {
        byte[] response = writeProtobuf("logs", GreptimeLogExport.encode(entries));
        try {
            long rejected = ExportLogsServiceResponse.parseFrom(response).getPartialSuccess().getRejectedLogRecords();
            if (rejected != 0) {
                throw new IllegalStateException("GreptimeDB rejected " + rejected + " queued log records");
            }
        } catch (InvalidProtocolBufferException ex) {
            throw new IllegalStateException("Invalid GreptimeDB OTLP log acknowledgement", ex);
        }
    }

    private static boolean isRetryable(HttpStatusCode statusCode) {
        return RETRYABLE_CLIENT_ERRORS.contains(statusCode.value());
    }

    private static String rejectionMessage(String signal, HttpClientErrorException exception) {
        String detail = exception.getResponseBodyAsString(StandardCharsets.UTF_8);
        if (!StringUtils.hasText(detail)) {
            detail = exception.getStatusText();
        }
        return "GreptimeDB rejected OTLP " + signal + " (" + exception.getStatusCode().value() + "): "
                + truncate(detail.strip());
    }

    /**
     * GreptimeDB error bodies can carry long internal detail, and this text ends up in a
     * {@code google.rpc.Status} message and in a grpc status description, where an oversized value
     * can overflow the trailer budget and cost the client the error itself.
     */
    private static String truncate(String detail) {
        return detail.length() <= MAX_REJECTION_DETAIL_LENGTH
                ? detail : detail.substring(0, MAX_REJECTION_DETAIL_LENGTH) + "...";
    }

    private HttpHeaders greptimeHeaders(String signal) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(PROTOBUF);
        headers.setAccept(List.of(PROTOBUF));
        headers.set(GREPTIME_DATABASE_HEADER, StringUtils.hasText(greptimeProperties.database())
                ? greptimeProperties.database() : "public");
        if ("metrics".equals(signal)) {
            headers.set(GREPTIME_PROMOTE_RESOURCE_HEADER, PROMOTED_RESOURCE_ATTRIBUTES);
        } else if ("traces".equals(signal)) {
            headers.set(GREPTIME_TRACE_TABLE_HEADER, WarehouseConstants.TRACE_TABLE_NAME);
            headers.set(GREPTIME_PIPELINE_HEADER, GreptimeNativeTraces.MODEL);
        } else {
            headers.set(GREPTIME_LOG_TABLE_HEADER, WarehouseConstants.LOG_TABLE_NAME);
        }
        if (StringUtils.hasText(greptimeProperties.username())
                && StringUtils.hasText(greptimeProperties.password())) {
            headers.setBasicAuth(greptimeProperties.username(), greptimeProperties.password(),
                    StandardCharsets.UTF_8);
        }
        return headers;
    }

    private String normalizeSignal(String signal) {
        String normalized = StringUtils.hasText(signal) ? signal.toLowerCase(Locale.ROOT) : "";
        if (!SIGNALS.contains(normalized)) {
            throw new IllegalArgumentException("Unsupported OTLP signal");
        }
        return normalized;
    }

    private String endpoint(String base, String path) {
        return StringUtils.trimTrailingCharacter(base, '/') + path;
    }
}
