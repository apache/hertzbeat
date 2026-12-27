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

package org.apache.hertzbeat.warehouse.constants;

/**
 * Warehouse configuration constants.
 */

public interface WarehouseConstants {

    String STORE = "store";

    String REAL_TIME = "real-time";

    /**
     * History database name.
     */
    interface HistoryName {
        String GREPTIME = "greptime";

        String INFLUXDB = "influxdb";

        String IOT_DB = "iot-db";

        String JPA = "jpa";

        String TD_ENGINE = "td-engine";

        String VM = "victoria-metrics";

        String VM_CLUSTER = "victoria-metrics.cluster";

        String QUEST_DB = "questdb";

        String DUCKDB = "duckdb";

        String DORIS = "doris";
    }

    /**
     * Real-time database name.
     */
    interface RealTimeName {

        String REDIS = "redis";

        String MEMORY = "memory";
    }

    String PROMQL_QUERY_INVALID = "promql_query_invalid";

    String PROMQL = "promql";

    String GREPTIME_PROMQL = "Greptime-promql";

    String SQL = "sql";

    String RANGE = "range";

    String INSTANT = "instant";

    String LOG_TABLE_NAME = "hertzbeat_otlp_logs";

    String TRACE_TABLE_NAME = "hertzbeat_otlp_traces";

    /** Intake-owned override used by APM resource aggregations. */
    String APM_NORMALIZED_RESOURCE = "hertzbeat.normalization.resource";

    String APM_INTEGRATION_ORIGINAL = "hertzbeat.normalization.integration.original";
    String APM_INTEGRATION_OBSERVED_AT = "hertzbeat.normalization.integration.observed_at";
    String APM_INTEGRATION_INPUT_HASH = "hertzbeat.normalization.integration.input_hash";

    String GREPTIME_QUERY_REST_TEMPLATE = "greptimeQueryRestTemplate";

    String GREPTIME_WRITE_REST_TEMPLATE = "greptimeWriteRestTemplate";

    String GREPTIME_INIT_REST_TEMPLATE = "greptimeInitRestTemplate";

}
