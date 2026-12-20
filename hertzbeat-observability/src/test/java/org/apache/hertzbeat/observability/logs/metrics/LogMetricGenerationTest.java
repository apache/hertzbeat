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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.ingestion.adapter.OtlpLogProtocolAdapter;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

class LogMetricGenerationTest {
    private final DriverManagerDataSource db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1");
    private final JdbcTemplate sql = new JdbcTemplate(db);
    private final LogMetricPolicy policy = new LogMetricPolicy(sql);
    private final TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(db));
    private final long bucket = System.currentTimeMillis() / 10_000 * 10_000 - 40_000;

    LogMetricGenerationTest() {
        Path root = Files.isDirectory(Path.of("hertzbeat-startup")) ? Path.of("") : Path.of("..");
        var migration = root.resolve("hertzbeat-startup/src/main/resources/db/migration/mysql/B200__current_schema.sql");
        new ResourceDatabasePopulator(new FileSystemResource(migration)).execute(db);
    }

    @Test
    void generatesOnlyMatchingTypedEventsAndRetriesDirtyWindows() {
        var rule = new LogMetricRule("logs_invoice", "service:invoice", "@amount", List.of("@region"), true, true);
        policy.save("owner", new LogMetricPolicy.Change(0, rule, null));
        var parser = mock(OtlpLogProtocolAdapter.class);
        var intake = new LogMetricIntake(policy, sql, parser);
        var batch = ExportLogsServiceRequest.newBuilder().addResourceLogs(ResourceLogs.getDefaultInstance()).build();
        when(parser.searchEntries(batch)).thenReturn(List.of(event("a", "invoice", 2, bucket), event("b", "invoice", 8, bucket),
                event("a", "invoice", 2, bucket), event("c", "shipping", 99, bucket), event("d", "invoice", "13", bucket),
                event("e", "invoice", 16, bucket - LogMetricIntake.MAX_AGE_MS)));
        for (String workspace : List.of("other", "owner", "owner")) {
            tx.executeWithoutResult(status -> intake.receive(workspace, batch));
        }
        assertEquals(2, sql.queryForObject("SELECT COUNT(*) FROM hzb_log_metric_sample", Integer.class));
        var writer = mock(LogMetricWriter.class);
        doThrow(new IllegalStateException("offline")).doNothing().when(writer).write(any(), eq(bucket), any(), any());
        var publisher = new LogMetricPublisher(sql, tx, writer);
        publisher.publish();
        assertEquals(1, sql.queryForObject("SELECT COUNT(*) FROM hzb_log_metric_window WHERE dirty=TRUE AND retry_at>0", Integer.class));
        sql.update("UPDATE hzb_log_metric_window SET retry_at=0");
        new LogMetricPublisher(sql, tx, writer).publish();
        var expected = Map.of("logs_invoice_count", 2.0, "logs_invoice_min", 2.0, "logs_invoice_max", 8.0,
                "logs_invoice_sum", 10.0, "logs_invoice_avg", 5.0, "logs_invoice_p50", 2.0, "logs_invoice_p75", 8.0,
                "logs_invoice_p90", 8.0, "logs_invoice_p95", 8.0, "logs_invoice_p99", 8.0);
        verify(writer, org.mockito.Mockito.times(2)).write("owner", bucket, Map.of("region", "west"), expected);
        assertEquals(0, sql.queryForObject("SELECT COUNT(*) FROM hzb_log_metric_window WHERE dirty=TRUE", Integer.class));
    }

    @Test
    void protectsEditsAndPhysicalTagAndMetricNames() {
        var rule = new LogMetricRule("logs_orders", "*", null, List.of(), false, true);
        policy.save("a", new LogMetricPolicy.Change(0, rule, null));
        assertThrows(ResponseStatusException.class, () -> policy.save("a", new LogMetricPolicy.Change(0, rule, null)));
        assertThrows(ResponseStatusException.class, () -> policy.save("a", new LogMetricPolicy.Change(1, rule, null)));
        var changed = new LogMetricRule(rule.name(), "*", "@duration", List.of(), false, true);
        assertThrows(IllegalArgumentException.class, () -> policy.save("a", new LogMetricPolicy.Change(1, changed, rule.name())));
        for (var groups : List.of(List.of("@region.name", "@region_name"), List.of("@a..b", "@a_b"),
                List.of("@workspace.id"), List.of("@hertzbeat.workspace_id"), List.of("@greptime_value"))) {
            assertThrows(IllegalArgumentException.class, () -> new LogMetricRule(rule.name(), "*", null, groups, false, true).compile());
        }
        assertThrows(IllegalArgumentException.class, () -> new LogMetricRule("logs_orders__sum", "*", null, List.of(), false, true).compile());
        var duration = new LogMetricRule("logs_duration", "*", "@duration", List.of(), false, true);
        policy.save("a", new LogMetricPolicy.Change(1, duration, null));
        var collidingCount = new LogMetricRule("logs_duration_sum", "*", null, List.of(), false, true);
        assertThrows(IllegalArgumentException.class, () -> policy.save("a", new LogMetricPolicy.Change(2, collidingCount, null)));
        assertEquals(List.of(), policy.read("b", false).rules());
    }

    private LogEntry event(String id, String service, Object amount, long time) {
        return LogEntry.builder().timeUnixNano(time * 1_000_000).resource(Map.of("service.name", service))
                .attributes(Map.of("log.record.uid", id, "region", "west", "amount", amount)).build();
    }
}
