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

import static org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.FailureCode.AUTHENTICATION_FAILED;
import static org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.FailureCode.BACKEND_UNAVAILABLE;
import static org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.FailureCode.NONE;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.FailureCode;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.RuntimeTelemetry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class OtelRuntimeExporterHealthTest {

    private static final String RETRY = "Exporting failed, will retry: connection refused\n";
    private static final String DENIED = "HTTP 401 Unauthorized\n";
    private final OtelRuntimeProperties properties = new OtelRuntimeProperties();
    private final OtelRuntimeTelemetryClient client = mock(OtelRuntimeTelemetryClient.class);
    private final OtelRuntimeTelemetryClient parser = new OtelRuntimeTelemetryClient();
    private OtelRuntimeStatusProvider provider;
    private Path log;

    @BeforeEach
    void start(@TempDir Path home) throws IOException {
        log = Files.createFile(home.resolve("otel-runtime.log"));
        properties.setEnabled(true);
        properties.setHome(home);
        properties.setLog(log.getFileName());
        var supervisor = mock(OtelRuntimeSupervisor.class);
        when(supervisor.snapshot()).thenReturn(new OtelRuntimeSnapshot(OtelRuntimeState.RUNNING, 42, 0, Instant.now(), "", OtelRuntimeDiagnosticsReader.Cursor.START));
        var classifier = new OtelRuntimeFailureClassifier();
        provider = new OtelRuntimeStatusProvider(properties, supervisor, client, new OtelRuntimeDiagnosticsReader(classifier), classifier);
    }

    @Test
    void emptyScrapeCannotConsumeRetryLoggedDuringTheScrape() {
        when(client.scrape(properties, false)).thenAnswer(invocation -> {
            var sample = parser.parse(metrics(0, 0, 5), false);
            Files.writeString(log, RETRY, StandardOpenOption.APPEND);
            return sample;
        }).thenReturn(parser.parse(metrics(1, 0, 5), false));
        assertEquals(NONE, provider.status().failureCode());
        assertEquals(BACKEND_UNAVAILABLE, provider.status().failureCode());
        assertEquals(BACKEND_UNAVAILABLE, provider.status().failureCode());
    }

    @Test
    void splitRetryLineIsNotLostAtAnEmptyScrape() throws IOException {
        Files.writeString(log, RETRY + "Exporting failed: connection ref");
        check(NONE, metrics(0, 0, 0));
        Files.writeString(log, "used\n", StandardOpenOption.APPEND);
        check(BACKEND_UNAVAILABLE, metrics(2, 0, 0));
    }

    @Test
    void missingQueueIsNotAnEmptyQueue() throws IOException {
        Files.writeString(log, RETRY);
        check(BACKEND_UNAVAILABLE, metrics(2, 0, 3) + logs(0, 0));
        check(BACKEND_UNAVAILABLE, logs(0, 0));
        check(BACKEND_UNAVAILABLE, "");
        check(BACKEND_UNAVAILABLE, metrics(1, 0, 4) + logs(0, 0));
        check(NONE, metrics(0, 0, 5) + logs(1, 0));
        check(NONE, metrics(1, 0, 5) + logs(0, 1));
    }

    @Test
    void onlyTheFailedSignalCanClearItsOwnBacklog() {
        check(BACKEND_UNAVAILABLE, metrics(2, 1, 3) + logs(0, 0));
        check(BACKEND_UNAVAILABLE, logs(0, 0));
        check(BACKEND_UNAVAILABLE, metrics(2, 1, 3) + logs(1, 0));
        check(NONE, metrics(0, 1, 5) + logs(1, 5));
        check(NONE, metrics(0, 2, 5) + logs(1, 6));
        check(NONE, metrics(1, 2, 6) + logs(1, 7));
    }

    @Test
    void retryFromOneExporterDoesNotApplyToOtherSignals() throws IOException {
        Files.writeString(log, "Exporting failed: connection refused {\"otelcol.signal\": \"metrics\"}\n");
        check(BACKEND_UNAVAILABLE, metrics(1, 0, 0) + logs(1, 1));
        check(NONE, metrics(0, 0, 1) + logs(1, 2));
        check(NONE, metrics(1, 0, 1) + logs(1, 3));
        Files.writeString(log, "status code 503 {\"otelcol.signal\": \"traces\"}\n", StandardOpenOption.APPEND);
        check(NONE, metrics(2, 0, 2) + logs(1, 4) + queue("traces", 0));
    }

    @Test
    void detectsReplacementLogThatGrewBeyondTheOldEnd() throws IOException {
        Files.writeString(log, RETRY + "quiet\n".repeat(20));
        check(NONE, metrics(0, 0, 5));
        Files.writeString(log, RETRY + "healthy\n".repeat(80));
        check(BACKEND_UNAVAILABLE, metrics(1, 0, 5));
    }

    @Test
    void lateRejectionMessageRequiresLaterSuccessFromTheSameExporter() throws IOException {
        check(NONE, metrics(0, 0, 8));
        check(NONE, metrics(0, 1, 8));
        Files.writeString(log, DENIED);
        check(AUTHENTICATION_FAILED, metrics(0, 1, 8) + logs(0, 5));
        Files.writeString(log, DENIED, StandardOpenOption.APPEND);
        check(AUTHENTICATION_FAILED, metrics(0, 2, 9) + logs(0, 6));
        check(AUTHENTICATION_FAILED, metrics(0, 2, 9) + logs(0, 7));
        check(NONE, metrics(0, 2, 10) + logs(0, 7));
        check(NONE, metrics(1, 2, 10));
    }

    @Test
    void queuedAuthenticationFailureCanBecomePermanentAfterTheLogLine() throws IOException {
        Files.writeString(log, DENIED);
        check(AUTHENTICATION_FAILED, metrics(1, 0, 8));
        check(AUTHENTICATION_FAILED, "");
        check(AUTHENTICATION_FAILED, metrics(0, 1, 8));
        check(AUTHENTICATION_FAILED, metrics(0, 1, 8));
        check(NONE, metrics(0, 1, 9));
    }

    @Test
    void partialScrapesRetainRetriesForMissingSignals() throws IOException {
        check(NONE, metrics(0, 0, 3) + logs(0, 1));
        Files.writeString(log, "status code 503 {\"otelcol.signal\": \"metrics\"}\n");
        check(NONE, logs(1, 2));
        check(BACKEND_UNAVAILABLE, metrics(2, 0, 3) + logs(1, 3));
        check(NONE, metrics(0, 0, 5) + logs(1, 4));
        check(NONE, metrics(1, 0, 5) + logs(1, 5));
    }

    @Test
    void successfulSendBeforeTheFinalQueueDrainClearsTheRejection() throws IOException {
        Files.writeString(log, DENIED);
        check(AUTHENTICATION_FAILED, metrics(2, 1, 8));
        check(AUTHENTICATION_FAILED, metrics(1, 1, 9));
        check(NONE, metrics(0, 1, 9));
        check(NONE, metrics(1, 1, 9));
    }

    private void check(FailureCode expected, String payload) {
        RuntimeTelemetry telemetry = parser.parse(payload, false);
        when(client.scrape(properties, false)).thenReturn(telemetry);
        assertEquals(expected, provider.status().failureCode(), payload);
    }

    private String metrics(long size, long failed, long sent) {
        return queue("metrics", size) + "otelcol_exporter_send_failed_metric_points_total " + failed + "\n"
                + "otelcol_exporter_sent_metric_points_total " + sent + "\n";
    }

    private String logs(long size, long sent) {
        return queue("logs", size) + "otelcol_exporter_sent_log_records_total " + sent + "\n";
    }

    private String queue(String name, long size) {
        return "otelcol_exporter_queue_size{data_type=\"" + name + "\"} " + size + "\n";
    }
}
