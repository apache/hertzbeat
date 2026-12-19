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

package org.apache.hertzbeat.observability.config;

import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeLogs;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeNativeTraces;
import jakarta.annotation.PostConstruct;
import java.io.IOException;
import org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.apache.hertzbeat.warehouse.db.GreptimeQueryGuard;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

/** Prepares signal tables in an explicitly provisioned self database, never creates a database. */
@Component
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class SelfTelemetryInitializer {
    private final SelfTelemetryProperties self;
    private final GreptimeProperties external;
    private final RestTemplate queryClient;
    private final GreptimeQueryGuard guard;

    public SelfTelemetryInitializer(SelfTelemetryProperties self, GreptimeProperties external,
            @Qualifier(WarehouseConstants.GREPTIME_QUERY_REST_TEMPLATE) RestTemplate queryClient,
            GreptimeQueryGuard guard) {
        this.self = self;
        this.external = external;
        this.queryClient = queryClient;
        this.guard = guard;
    }

    @PostConstruct
    public void initialize() {
        if (!self.isEnabled()) {
            return;
        }
        try {
            self.validateAgainst(external.database());
        } catch (IllegalArgumentException invalid) {
            self.markUnavailable("CONFIGURATION_INVALID");
            return;
        }
        GreptimeProperties properties = new GreptimeProperties(external.enabled(), external.grpcEndpoints(),
                external.httpEndpoint(), self.getDatabase(), external.username(), external.password(), external.expireTime());
        try {
            GreptimeSqlQueryExecutor executor = createExecutor(properties);
            GreptimeNativeTraces.initialize(executor, GreptimeNativeLogs.validateStorage(executor));
            self.markReady();
        } catch (IOException | RuntimeException failure) {
            // External ingestion remains available. Self queries report unavailable, never fall back.
            self.markUnavailable("STORAGE_UNAVAILABLE");
        }
    }

    GreptimeSqlQueryExecutor createExecutor(GreptimeProperties properties) {
        return new GreptimeSqlQueryExecutor(properties, queryClient, guard);
    }

}
