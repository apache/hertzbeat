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

package org.apache.hertzbeat.observability.ingestion.service.impl;

import static io.opentelemetry.proto.metrics.v1.AggregationTemporality.AGGREGATION_TEMPORALITY_CUMULATIVE;
import static io.opentelemetry.proto.metrics.v1.AggregationTemporality.AGGREGATION_TEMPORALITY_DELTA;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.DataPointFlags;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Histogram;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import io.opentelemetry.proto.metrics.v1.Sum;
import io.opentelemetry.proto.resource.v1.Resource;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySource;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;

class GreptimeCounterEpochWriterTest {
    private static final int MISSING = DataPointFlags.DATA_POINT_FLAGS_NO_RECORDED_VALUE_MASK_VALUE;
    private static final String COUNTER = "d27e848084850bfbceb72c74ec9fe55eb037022dcb23b29cc80df33ead66bb11";
    private static final String COUNT = "2d6b9fd8ce4daf30f78133c578df3a6ec4d465f74b5020b18d3fee210b8c2b69";
    private static final String SUM = "6e4d264031d398e947b58cbdc7917976dd521c8b1b9da86548410cb30d3ada53";
    @SuppressWarnings("unchecked")
    private final ObjectProvider<GreptimeSqlQueryExecutor> provider = mock(ObjectProvider.class);
    private final GreptimeSqlQueryExecutor db = mock(GreptimeSqlQueryExecutor.class);
    private final GreptimeCounterEpochWriter writer = new GreptimeCounterEpochWriter(provider);

    @Test
    void usesTheNativeStreamAndExactNanosecondsIncludingAnUnspecifiedStart() {
        var resource = Resource.newBuilder().addAttributes(text("service.namespace", "ops")).addAttributes(text("service.name", "orders"))
                .addAttributes(text("host.name", "west")).addAttributes(text("unpromoted", "ignore"));
        var point = NumberDataPoint.newBuilder().setTimeUnixNano(1_234_567_891L).setAsDouble(-0.0)
                .addAttributes(text("host.name", "east")).addAttributes(text("rack.slot", "first")).addAttributes(text("rack-slot", ""))
                .addAttributes(KeyValue.newBuilder().setKey("min").setValue(AnyValue.newBuilder().setDoubleValue(Double.MIN_VALUE)))
                .addAttributes(KeyValue.newBuilder().setKey("tie").setValue(AnyValue.newBuilder().setDoubleValue(1_000_000_000_000_000.25)));
        var sum = counter().addDataPoints(point).addDataPoints(point.setTimeUnixNano(1_234_567_892L).setStartTimeUnixNano(999).setAsDouble(Double.MIN_VALUE));
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT"))).thenReturn(2L);
        writer.store("east'one", batch(resource, named().setSum(sum)));
        var sql = ArgumentCaptor.forClass(String.class);
        verify(db).executeMutationStrict(sql.capture());
        String columns = ",'east''one','" + COUNTER + "','81498834c0f15f50e2fc698f3f768557c8c59248fdccab1af5dbdd2f89184d49',";
        assertThat(sql.getValue()).contains("(to_timestamp_nanos(1234567891)" + columns + "0,CAST('-0.0' AS DOUBLE))",
                "(to_timestamp_nanos(1234567892)" + columns + "999,CAST('" + Double.MIN_VALUE + "' AS DOUBLE))");
    }

    @Test
    void writesOnlyRecordedFiniteCumulativeScalarComponents() {
        var point = NumberDataPoint.newBuilder().setTimeUnixNano(73).setAsInt(0);
        var hist = HistogramDataPoint.newBuilder().setTimeUnixNano(81).setCount(Long.MIN_VALUE + 2049).setSum(10);
        var h = Histogram.newBuilder().setAggregationTemporality(AGGREGATION_TEMPORALITY_CUMULATIVE).addDataPoints(hist)
                .addDataPoints(hist.setTimeUnixNano(82).setCount(0).clearSum())
                .addDataPoints(hist.setTimeUnixNano(83).setSum(Double.NaN)).addDataPoints(hist.setTimeUnixNano(84).setSum(1).setFlags(MISSING));
        var sum = counter().addDataPoints(point).addDataPoints(point.clearValue()).addDataPoints(point.setAsDouble(Double.NaN))
                .addDataPoints(point.setAsDouble(Double.POSITIVE_INFINITY)).addDataPoints(point.setAsInt(42).setFlags(MISSING));
        var input = batch(Resource.newBuilder(), named().setSum(sum), named().setHistogram(h), named().setHistogram(h.setAggregationTemporality(AGGREGATION_TEMPORALITY_DELTA)),
                named().setGauge(Gauge.newBuilder().addDataPoints(point.clearFlags())), named().setSum(counter().setIsMonotonic(false).addDataPoints(point)),
                named().setSum(counter().setAggregationTemporality(AGGREGATION_TEMPORALITY_DELTA).addDataPoints(point)));
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT INTO hertzbeat_counter_epochs"))).thenReturn(5L);
        when(db.executeMutationStrict(startsWith("INSERT INTO hertzbeat_counter_integer_values"))).thenReturn(1L);
        writer.store("east", input);
        var sql = ArgumentCaptor.forClass(String.class);
        verify(db, times(2)).executeMutationStrict(sql.capture());
        assertThat(sql.getAllValues().getFirst()).contains("hertzbeat_counter_integer_values", "'9223372036854777857'");
        assertThat(sql.getValue()).containsOnlyOnce(COUNTER).containsOnlyOnce(SUM).contains("CAST('9.223372036854778E18' AS DOUBLE)")
                .contains("CAST('10.0' AS DOUBLE)").doesNotContain("to_timestamp_nanos(84)", "NaN", "Infinity");
        assertThat(sql.getValue().split(COUNT, -1)).hasSize(4);
    }

    @Test
    void requiresExactAcknowledgementsForBothWideIntegerAndBinary64Origins() {
        var point = NumberDataPoint.newBuilder().setTimeUnixNano(101).setAsInt(Long.MAX_VALUE);
        var input = batch(Resource.newBuilder(), named().setSum(counter().addDataPoints(point).addDataPoints(point.setTimeUnixNano(102).setAsDouble(0x1p63))));
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT INTO hertzbeat_counter_integer_values"))).thenReturn(1L, 2L);
        when(db.executeMutationStrict(startsWith("INSERT INTO hertzbeat_counter_epochs"))).thenReturn(2L);
        assertThatThrownBy(() -> writer.store("west", input)).isInstanceOfSatisfying(StatusRuntimeException.class,
                error -> assertThat(error.getStatus().getCode()).isEqualTo(Status.Code.UNAVAILABLE));
        writer.store("west", input);
        var sql = ArgumentCaptor.forClass(String.class);
        verify(db, times(3)).executeMutationStrict(sql.capture());
        var exact = sql.getAllValues().getFirst();
        assertThat(exact).contains("'9223372036854775807'", "'9223372036854775808'");
        assertThat(sql.getAllValues().get(1)).isEqualTo(exact);
        assertThat(sql.getAllValues().getLast()).contains("hertzbeat_counter_epochs", "CAST('9.223372036854776E18' AS DOUBLE)");
    }

    @Test
    void refusesUnsignedNanosOutsideNativeRange() {
        var counter = named().setSum(counter().addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(73).setStartTimeUnixNano(-1L).setAsInt(1)));
        var hist = named().setHistogram(Histogram.newBuilder().setAggregationTemporality(AGGREGATION_TEMPORALITY_CUMULATIVE)
                .addDataPoints(HistogramDataPoint.newBuilder().setTimeUnixNano(Long.MIN_VALUE).setCount(1)));
        for (var metric : List.of(counter, hist)) {
            assertThatThrownBy(() -> writer.store("east", batch(Resource.newBuilder(), metric))).isInstanceOfSatisfying(StatusRuntimeException.class,
                    error -> assertThat(error.getStatus().getCode()).isEqualTo(Status.Code.OUT_OF_RANGE));
        }
        verifyNoInteractions(provider);
    }

    @Test
    void requiresWorkspaceOnlyForRecordedOrigins() {
        writer.store(null, batch(Resource.newBuilder(), named().setSum(counter().addDataPoints(NumberDataPoint.getDefaultInstance()))));
        assertThatThrownBy(() -> writer.store(" ", one())).isInstanceOfSatisfying(StatusRuntimeException.class,
                error -> assertThat(error.getStatus().getCode()).isEqualTo(Status.Code.UNAUTHENTICATED));
        verifyNoInteractions(provider);
    }

    @Test
    void followsTheExternalForwarderAndRestoresAnAmbientReadRoute() throws Exception {
        var route = new TelemetrySourceContext.Route(TelemetrySource.SELF, "self_db", "self_workspace");
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT"))).thenAnswer(call -> {
            assertThat(TelemetrySourceContext.database("external_db")).isEqualTo("external_db");
            return 1L;
        });
        TelemetrySourceContext.call(route, () -> {
            writer.store("east", one());
            assertThat(TelemetrySourceContext.capture()).isEqualTo(route);
            return null;
        });
    }

    @Test
    void createsOnMissingTableAndRequiresAnExactInsertAcknowledgementOnRetry() {
        var missing = HttpClientErrorException.create(HttpStatus.BAD_REQUEST, "missing", null,
                "{\"code\":4001,\"error\":\"Table not found: greptime.public.hertzbeat_counter_epochs\"}".getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8);
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT"))).thenThrow(missing).thenReturn(0L, 1L);
        assertThatThrownBy(() -> writer.store("east", one())).isInstanceOfSatisfying(StatusRuntimeException.class,
                error -> assertThat(error.getStatus().getCode()).isEqualTo(Status.Code.UNAVAILABLE));
        writer.store("east", one());
        verify(db).executeMutationStrict(startsWith("CREATE TABLE IF NOT EXISTS hertzbeat_counter_epochs"));
        var insert = ArgumentCaptor.forClass(String.class);
        verify(db, times(4)).executeMutationStrict(insert.capture());
        List<String> attempts = insert.getAllValues().stream().filter(s -> s.startsWith("INSERT")).toList();
        assertThat(attempts).hasSize(3).containsOnly(attempts.getFirst());
    }

    @Test
    void chunksRowsAndRejectsAnOversizedSingleRowBeforeStorage() {
        var sum = counter();
        for (int i = 201; i > 0; i--) {
            sum.addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(i).setAsInt(i));
        }
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT"))).thenReturn(100L, 100L, 1L);
        writer.store("west", batch(Resource.newBuilder(), named().setSum(sum)));
        var sql = ArgumentCaptor.forClass(String.class);
        verify(db, times(3)).executeMutationStrict(sql.capture());
        assertThat(sql.getAllValues()).extracting(s -> s.split("to_timestamp_nanos", -1).length - 1).containsExactly(100, 100, 1);
        assertThatThrownBy(() -> writer.store("w".repeat(262_144), one())).isInstanceOfSatisfying(StatusRuntimeException.class,
                error -> assertThat(error.getStatus().getCode()).isEqualTo(Status.Code.RESOURCE_EXHAUSTED));
    }

    @Test
    void alsoBoundsStatementLengthWhenTheRowCountIsSmall() {
        var sum = counter().addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(7).setAsInt(1))
                .addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(8).setAsInt(2));
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT"))).thenReturn(1L);
        writer.store("w".repeat(140_000), batch(Resource.newBuilder(), named().setSum(sum)));
        var sql = ArgumentCaptor.forClass(String.class);
        verify(db, times(2)).executeMutationStrict(sql.capture());
        assertThat(sql.getAllValues()).allSatisfy(statement -> assertThat(statement.length()).isLessThanOrEqualTo(262_144));
    }

    private static ExportMetricsServiceRequest one() {
        return batch(Resource.newBuilder(), named().setSum(counter().addDataPoints(NumberDataPoint.newBuilder().setTimeUnixNano(25).setAsInt(1))));
    }

    private static Sum.Builder counter() {
        return Sum.newBuilder().setIsMonotonic(true).setAggregationTemporality(AGGREGATION_TEMPORALITY_CUMULATIVE);
    }

    private static Metric.Builder named() {
        return Metric.newBuilder().setName("requests").setUnit(" By ");
    }

    private static ExportMetricsServiceRequest batch(Resource.Builder resource, Metric.Builder... metrics) {
        var scope = ScopeMetrics.newBuilder();
        scope.getScopeBuilder().addAttributes(text("from.scope", "ignore"));
        for (var metric : metrics) {
            scope.addMetrics(metric);
        }
        return ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder().setResource(resource).addScopeMetrics(scope)).build();
    }

    private static KeyValue text(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }
}
