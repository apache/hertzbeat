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

package org.apache.hertzbeat.manager.service.metrics;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.google.re2j.PatternSyntaxException;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.observability.metrics.inventory.greptime.GreptimeMetricActivity;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeMetricReads;
import org.apache.hertzbeat.warehouse.db.GreptimeMetricQueryParser;
import org.apache.hertzbeat.warehouse.db.QueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import tools.jackson.databind.JsonNode;

/** Resolves metric names only in native query operands, using the rule's configured executor. */
@Component
@Slf4j
@RequiredArgsConstructor
class MetricAlertReferences implements GreptimeMetricReads.Recorder {
    enum Match {
        YES, NO, UNKNOWN
    }

    private final List<QueryExecutor> executors;
    private final Optional<GreptimeMetricQueryParser> parser;
    private final Optional<GreptimeProperties> greptime;
    private final GreptimeMetricActivity activity;
    // Only syntax is cached. The rule, its ownership and its current expression are reread on every page.
    private final Cache<String, JsonNode> syntax = Caffeine.newBuilder().maximumSize(128).build();

    Match match(AlertDefine rule, String workspace, String metric) {
        String binding = DataSourceService.metricProvider(rule);
        var provider = executors.stream().filter(e -> e.support(rule.getDatasource()))
                .filter(e -> binding == null || binding.equals(e.getDatasource())).findFirst();
        if (provider.isEmpty()) {
            return Match.UNKNOWN;
        }
        String name = provider.get().getDatasource();
        if (!WarehouseConstants.GREPTIME_PROMQL.equals(name) && !"Greptime-sql".equals(name)) {
            return Match.NO;
        }
        String expression = rule.getExpr();
        if (expression == null || expression.length() > DataSourceService.MAX_QUERY_LENGTH) {
            return Match.UNKNOWN;
        }
        try {
            boolean unknown = false;
            for (String script : MetricRuleQueries.read(expression)) {
                Match result = WarehouseConstants.GREPTIME_PROMQL.equals(name)
                        ? promql(script, workspace, metric) : MetricSqlReferences.match(script, workspace, metric, database());
                if (result == Match.YES) {
                    return result;
                }
                unknown |= result == Match.UNKNOWN;
            }
            return unknown ? Match.UNKNOWN : Match.NO;
        } catch (org.antlr.v4.runtime.misc.ParseCancellationException invalidDefinition) {
            return Match.UNKNOWN;
        }
    }

    private Match promql(String script, String workspace, String metric) {
        if (parser.isEmpty()) {
            return Match.UNKNOWN;
        }
        try {
            var tree = syntax.get(script, parser.get()::parse);
            return references(tree, workspace, metric) ? Match.YES : Match.NO;
        } catch (HttpClientErrorException.UnprocessableContent | HttpClientErrorException.BadRequest | PatternSyntaxException unsupported) {
            return Match.UNKNOWN;
        }
    }

    @Override
    public void record(String workspace, Set<GreptimeMetricReads.Operand> reads) {
        Set<String> metrics = new LinkedHashSet<>();
        for (var read : reads) {
            try {
                if (WarehouseConstants.GREPTIME_PROMQL.equals(read.provider()) && parser.isPresent()) {
                    var tree = syntax.get(read.script(), parser.get()::parse);
                    MetricPromqlSelector.read(tree).map(selector -> selector.ownedMetric(workspace))
                            .filter(Objects::nonNull).forEach(metrics::add);
                } else if ("Greptime-sql".equals(read.provider())) {
                    metrics.addAll(MetricSqlReferences.ownedMetrics(read.script(), workspace, database()));
                }
            } catch (RuntimeException unsupported) {
                log.debug("Could not attribute a native metric operand", unsupported);
            }
        }
        activity.queried(workspace, metrics);
    }

    private String database() {
        return TelemetrySourceContext.database(greptime.map(GreptimeProperties::database).orElse("public"));
    }

    static boolean references(JsonNode node, String workspace, String metric) {
        return MetricPromqlSelector.read(node).anyMatch(selector -> selector.matches(workspace, metric));
    }
}
