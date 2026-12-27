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

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_INTEGRATION_ORIGINAL;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.TRACE_TABLE_NAME;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.attribute;
import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Groups the original integration aliases from deduplicated SDK spans before and after migration. */
@Repository
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeIntegrationOverrides {

    private final GreptimeSqlQueryExecutor executor;

    /** Counts of all observed spans and those carrying intake migration provenance. */
    public record Row(String baseService, String overrideService, long spans, long migratedSpans) {
    }

    /** One alphabetically ordered page and whether another matching name exists. */
    public record Page(List<Row> rows, boolean more) {
    }

    public Page read(String workspace, long start, long end, String search, String environment, int page) {
        if (workspace == null || workspace.isBlank() || start < 0 || end <= start
                || end - start > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS || page < 0
                || search != null && search.length() > 128 || environment != null && environment.length() > 128) {
            throw new IllegalArgumentException("otlp_rename_preview_scope");
        }
        if (executor.discoverTables().stream().noneMatch(row -> row.containsValue(TRACE_TABLE_NAME))) {
            return new Page(List.of(), false);
        }
        String base = attribute("span_attributes", "_dd.base_service");
        String original = attribute("span_attributes", APM_INTEGRATION_ORIGINAL);
        String reported = "COALESCE(" + attribute("resource_attributes", "hertzbeat.normalization.service.original") + ",service_name)";
        String source = attribute("span_attributes", "_dd.svc_src");
        String spanService = attribute("span_attributes", "service.name");
        String sdk = attribute("resource_attributes", "telemetry.sdk.name");
        String input = "SELECT " + base + " AS base_name," + spanService + " AS span_service," + source + " AS sdk_source,"
                + reported + " AS reported_name," + original + " AS migrated_name,scope_name," + sdk + " AS sdk,env FROM "
                + GreptimeServiceSpans.observations(workspace, start, end) + " scoped";
        String candidates = "SELECT *,COALESCE(migrated_name,span_service,reported_name) AS alias_name FROM (" + input + ") sdk_spans"
                + " WHERE migrated_name IS NOT NULL OR base_name=reported_name OR ((scope_name='Datadog' OR sdk='Datadog')"
                + " AND (span_service IS NULL OR span_service=reported_name))";
        String filters = "base_name<>alias_name AND trim(sdk_source)<>'' AND sdk_source<>'m'"
                + " AND sdk_source NOT LIKE 'opt.%' AND length(base_name) BETWEEN 1 AND 256 AND length(alias_name) BETWEEN 1 AND 256"
                + " AND trim(base_name)<>'' AND trim(alias_name)<>''";
        if (environment != null && !environment.isBlank()) {
            filters += " AND env=" + literal(environment);
        }
        if (search != null && !search.isBlank()) {
            String needle = "lower(" + literal(search.strip()) + ")";
            filters += " AND (strpos(lower(base_name)," + needle + ")>0 OR strpos(lower(alias_name)," + needle + ")>0)";
        }
        int size = 20;
        var result = executor.executeStrict("SELECT base_name,alias_name,COUNT(*) AS spans,COUNT(migrated_name) AS migrated"
                + " FROM (" + candidates + ") candidates WHERE " + filters + " GROUP BY base_name,alias_name ORDER BY base_name,alias_name"
                + " LIMIT " + (size + 1) + " OFFSET " + ((long) page * size));
        var rows = result.stream().limit(size).map(row -> new Row((String) row.get("base_name"), (String) row.get("alias_name"),
                ((Number) row.get("spans")).longValue(), ((Number) row.get("migrated")).longValue())).toList();
        return new Page(rows, result.size() > size);
    }
}
