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

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.time.Duration;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeTableRetention;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/** Native retention of the external OTLP metric engine's physical table, which inherits its database TTL. */
@Component
final class GreptimeMetricRetention {
    private final ObjectProvider<GreptimeSqlQueryExecutor> executors;
    private final Cache<String, Long> cache = Caffeine.newBuilder().maximumSize(1).expireAfterWrite(Duration.ofSeconds(5)).build();

    GreptimeMetricRetention(ObjectProvider<GreptimeSqlQueryExecutor> executors) {
        this.executors = executors;
    }

    long nanos() {
        return cache.get("external", ignored -> {
            try {
                // Ingest always forwards to the configured external database.
                return TelemetrySourceContext.call(null, () -> GreptimeTableRetention.METRICS.nanos(executors.getObject()));
            } catch (Exception error) {
                throw new IllegalStateException("Cannot resolve native metric retention", error);
            }
        });
    }
}
