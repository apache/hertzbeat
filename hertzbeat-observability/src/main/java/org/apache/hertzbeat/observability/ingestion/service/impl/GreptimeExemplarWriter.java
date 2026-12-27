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

import io.grpc.Status;
import io.opentelemetry.proto.metrics.v1.Exemplar;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.metrics.exemplars.MetricExemplars;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;

/** Upsert the recorded observations only after all forwarded data points have been acknowledged. */
@Component
final class GreptimeExemplarWriter {
    private static final int BATCH_ROWS = 100;
    private static final int BATCH_CHARS = 262_144;
    private static final String TABLE = MetricExemplars.TABLE;
    private static final String DDL = "CREATE TABLE IF NOT EXISTS " + TABLE + " (sample_time TIMESTAMP(9) TIME INDEX,"
            + " workspace STRING, instrument STRING, observation_key STRING, observed_ns BIGINT, measured STRING, unit STRING,"
            + " series STRING, trace_id STRING, span_id STRING, bucket_bound STRING, has_sum BOOLEAN, kind STRING,"
            + " PRIMARY KEY(workspace,instrument,observation_key))";
    private static final String INSERT = "INSERT INTO " + TABLE
            + " (sample_time,workspace,instrument,observation_key,observed_ns,measured,unit,series,trace_id,span_id,bucket_bound,has_sum,kind) VALUES ";
    private final ObjectProvider<GreptimeSqlQueryExecutor> executors;

    GreptimeExemplarWriter(ObjectProvider<GreptimeSqlQueryExecutor> executors) {
        this.executors = executors;
    }

    int store(String workspace, List<OtlpExemplarBatch.Point> points) {
        if (points.isEmpty()) {
            return 0;
        }
        if (workspace == null || workspace.isBlank()) {
            throw Status.UNAUTHENTICATED.withDescription("Metric exemplars require an authenticated workspace.").asRuntimeException();
        }
        try {
            var sql = executors.getObject();
            List<String> rows = new ArrayList<>();
            int chars = 0;
            int missing = 0;
            for (var point : points) {
                String labels = point.labels();
                String pointKey = DigestUtils.sha256Hex(point.kind() + "/" + point.unit() + "/" + DigestUtils.sha256Hex(labels));
                for (int i = 0; i < point.observations().size(); i++) {
                    var exemplar = point.observations().get(i);
                    if (point.time() <= 0 || exemplar.getTimeUnixNano() <= 0 || (!exemplar.hasAsDouble() && !exemplar.hasAsInt())) {
                        missing++;
                        continue;
                    }
                    String key = DigestUtils.sha256Hex(pointKey + "/" + i + "/" + DigestUtils.sha256Hex(exemplar.toByteArray()));
                    String row = row(workspace, point, labels, key, exemplar);
                    if (!rows.isEmpty() && (rows.size() >= BATCH_ROWS || chars + row.length() > BATCH_CHARS)) {
                        insert(sql, rows);
                        chars = 0;
                    }
                    rows.add(row);
                    chars += row.length();
                }
            }
            if (!rows.isEmpty()) {
                insert(sql, rows);
            }
            return missing;
        } catch (RuntimeException error) {
            throw Status.UNAVAILABLE.withDescription("Metric exemplar storage is unavailable.").withCause(error).asRuntimeException();
        }
    }

    private static void insert(GreptimeSqlQueryExecutor executor, List<String> rows) {
        String insert = INSERT + String.join(",", rows);
        long affected;
        try {
            affected = executor.executeMutationStrict(insert);
        } catch (HttpClientErrorException error) {
            var reason = JsonUtil.fromJsonQuietly(error.getResponseBodyAsString());
            if (error.getStatusCode().value() != 400 || reason == null || reason.path("code").asInt() != 4001
                    || !reason.path("error").asText("").endsWith("." + TABLE)) {
                throw error;
            }
            executor.executeMutationStrict(DDL);
            affected = executor.executeMutationStrict(insert);
        }
        if (affected != rows.size()) {
            throw new IllegalStateException("Incomplete metric exemplar acknowledgement");
        }
        rows.clear();
    }

    private static String row(String workspace, OtlpExemplarBatch.Point p, String labels, String key, Exemplar ex) {
        boolean classic = "histogram".equals(p.kind());
        double value = ex.hasAsInt() ? ex.getAsInt() : ex.getAsDouble();
        String bucket = null;
        if (classic && !Double.isNaN(value)) {
            // Explicit upper bounds use numeric equality for positive and negative zero.
            int found = Collections.binarySearch(p.bounds(), value, (a, b) -> a.doubleValue() == b.doubleValue() ? 0 : Double.compare(a, b));
            int index = found >= 0 ? found : -found - 1;
            // OTLP integer observations remain exact even when the nearest double equals a bucket bound.
            if (found >= 0 && ex.hasAsInt() && Double.isFinite(value)
                    && BigDecimal.valueOf(ex.getAsInt()).compareTo(new BigDecimal(p.bounds().get(found))) > 0) {
                index++;
            }
            bucket = index < p.bounds().size() ? OtlpExemplarBatch.numericLabel(p.bounds().get(index)) : "inf";
        }
        return "(to_timestamp_nanos(" + p.time() + ")," + literal(workspace) + "," + literal(p.instrument()) + ",'" + key + "',"
                + ex.getTimeUnixNano() + "," + literal(ex.hasAsInt() ? Long.toString(ex.getAsInt()) : Double.toString(value))
                + "," + literal(p.unit()) + "," + literal(labels) + "," + literal(OtlpExemplarBatch.id(ex.getTraceId(), 16))
                + "," + literal(OtlpExemplarBatch.id(ex.getSpanId(), 8)) + "," + literal(bucket) + "," + p.hasSum() + "," + literal(p.kind()) + ")";
    }

    private static String literal(String value) {
        return value == null ? "NULL" : "'" + value.replace("'", "''") + "'";
    }
}
