/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.opentelemetry.proto.metrics.v1.Exemplar;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

class GreptimeExemplarWriterTest {
    @SuppressWarnings("unchecked")
    private final ObjectProvider<GreptimeSqlQueryExecutor> provider = mock(ObjectProvider.class);
    private final GreptimeExemplarWriter writer = new GreptimeExemplarWriter(provider);

    @Test
    void rejectsUnknownWorkspaceBeforeWriting() {
        assertThatThrownBy(() -> writer.store(null, List.of(point(Exemplar.getDefaultInstance()))))
                .isInstanceOfSatisfying(StatusRuntimeException.class, error -> assertThat(error.getStatus().getCode()).isEqualTo(Status.Code.UNAUTHENTICATED));
        verifyNoInteractions(provider);
    }

    @Test
    void reportsMissingMeasurementsAndRequiresCompleteStorageAcknowledgement() {
        var sql = mock(GreptimeSqlQueryExecutor.class);
        when(provider.getObject()).thenReturn(sql);
        assertThat(writer.store("east", List.of(point(Exemplar.getDefaultInstance())))).isOne();
        verifyNoInteractions(sql);
        when(sql.executeMutationStrict(startsWith("INSERT"))).thenReturn(0L, 1L);
        var recorded = point(Exemplar.newBuilder().setTimeUnixNano(99).setAsInt(0).build());
        assertThatThrownBy(() -> writer.store("east", List.of(recorded)))
                .isInstanceOfSatisfying(StatusRuntimeException.class, error -> assertThat(error.getStatus().getCode()).isEqualTo(Status.Code.UNAVAILABLE));
        assertThat(writer.store("east", List.of(recorded))).isZero();
    }

    @Test
    void assignsAnExactWideIntegerToItsObservedBucket() {
        var sql = mock(GreptimeSqlQueryExecutor.class);
        when(provider.getObject()).thenReturn(sql);
        when(sql.executeMutationStrict(startsWith("INSERT"))).thenReturn(1L);
        var measured = Exemplar.newBuilder().setTimeUnixNano(99).setAsInt(9_007_199_254_740_993L).build();
        var histogram = new OtlpExemplarBatch.Point("size", "histogram", "By", Map.of(), List.of(), 101L,
                List.of(9_007_199_254_740_992d), true, List.of(measured));
        assertThat(writer.store("east", List.of(histogram))).isZero();
        verify(sql).executeMutationStrict(org.mockito.ArgumentMatchers.contains("'9007199254740993','By','{}',NULL,NULL,'inf',true,'histogram'"));
    }

    @Test
    void matchesPositiveZeroToAnExplicitNegativeZeroBoundary() {
        var sql = mock(GreptimeSqlQueryExecutor.class);
        when(provider.getObject()).thenReturn(sql);
        when(sql.executeMutationStrict(startsWith("INSERT"))).thenReturn(1L);
        var measured = Exemplar.newBuilder().setTimeUnixNano(99).setAsDouble(0.0).build();
        var histogram = new OtlpExemplarBatch.Point("size", "histogram", "By", Map.of(), List.of(), 101L,
                List.of(-0.0), true, List.of(measured));
        assertThat(writer.store("east", List.of(histogram))).isZero();
        verify(sql).executeMutationStrict(org.mockito.ArgumentMatchers.contains("NULL,NULL,'-0',true,'histogram'"));
    }

    private static OtlpExemplarBatch.Point point(Exemplar exemplar) {
        return new OtlpExemplarBatch.Point("size", "gauge", "By", Map.of(), List.of(), 100L, List.of(), false, List.of(exemplar));
    }
}
