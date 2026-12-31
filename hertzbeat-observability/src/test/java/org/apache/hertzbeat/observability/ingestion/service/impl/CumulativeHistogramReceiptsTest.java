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

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.grpc.StatusRuntimeException;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.common.v1.InstrumentationScope;
import io.opentelemetry.proto.metrics.v1.AggregationTemporality;
import io.opentelemetry.proto.metrics.v1.Histogram;
import io.opentelemetry.proto.metrics.v1.HistogramDataPoint;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import java.util.ArrayList;
import java.util.List;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

class CumulativeHistogramReceiptsTest {
    @Test
    void preservesExactDuplicateIdentityAndSeparatesSourceConflicts() {
        var p = HistogramDataPoint.newBuilder().setStartTimeUnixNano(13).setTimeUnixNano(31).setCount(1)
                .addExplicitBounds(0).addBucketCounts(1).addBucketCounts(0);
        var input = packet("one", p);
        assertThat(rows(input)).isEqualTo(rows(packet("one", p.setSum(0)))).hasSize(1);
        assertThat(rows(input)).isNotEqualTo(rows(packet("two", p)));
        assertThat(rows(input)).isNotEqualTo(rows(packet("one", p.setBucketCounts(0, 0).setBucketCounts(1, 1))));
        assertThat(rows(packet("one", p.setFlags(1)))).isEmpty();
    }

    @Test
    @SuppressWarnings("unchecked")
    void requiresCompleteAcknowledgementAndRetriesTheIdenticalStatement() {
        ObjectProvider<GreptimeSqlQueryExecutor> provider = mock(ObjectProvider.class);
        var db = mock(GreptimeSqlQueryExecutor.class);
        when(provider.getObject()).thenReturn(db);
        when(db.executeMutationStrict(startsWith("INSERT INTO hertzbeat_histogram_reports "))).thenReturn(0L, 1L);
        var writer = new GreptimeCounterEpochWriter(provider);
        var p = HistogramDataPoint.newBuilder().setStartTimeUnixNano(12).setTimeUnixNano(17).setCount(1).addBucketCounts(1);
        var input = packet("first", p);
        assertThatThrownBy(() -> writer.storeHistogramReports("west", input)).isInstanceOf(StatusRuntimeException.class);
        writer.storeHistogramReports("west", input);
        var statements = ArgumentCaptor.forClass(String.class);
        verify(db, times(2)).executeMutationStrict(statements.capture());
        assertThat(statements.getAllValues().getFirst()).isEqualTo(statements.getValue()).contains("to_timestamp_nanos(17),'west'");
    }

    private static List<String> rows(ExportMetricsServiceRequest input) {
        var rows = new ArrayList<String>();
        CumulativeHistogramReceipts.capture("west", input, rows::add);
        return rows;
    }

    private static ExportMetricsServiceRequest packet(String scopeName, HistogramDataPoint.Builder point) {
        var histogram = Histogram.newBuilder().setAggregationTemporality(AggregationTemporality.AGGREGATION_TEMPORALITY_CUMULATIVE).addDataPoints(point);
        var scope = ScopeMetrics.newBuilder().setScope(InstrumentationScope.newBuilder().setName(scopeName))
                .addMetrics(Metric.newBuilder().setName("rpc.duration").setHistogram(histogram));
        return ExportMetricsServiceRequest.newBuilder().addResourceMetrics(ResourceMetrics.newBuilder().addScopeMetrics(scope)).build();
    }
}
