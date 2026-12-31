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

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpMetricSemanticLabels;
import org.apache.hertzbeat.observability.logs.query.LogSearchEvaluator;
import org.apache.hertzbeat.observability.logs.query.LogSearchParser;

/** A named external metric drawn from the governed log stream. An absent measure selects event count. */
public record LogMetricRule(String name, String query, String measure, List<String> groups, boolean percentiles, boolean enabled) {
    private static final Pattern NAME = Pattern.compile("logs_[a-z][a-z0-9]*(_[a-z0-9]+)*");
    private static final Pattern FIELD = Pattern.compile("(@|resource\\.)[a-zA-Z][a-zA-Z0-9_.-]{0,95}");

    private static final Pattern SEPARATORS = Pattern.compile("[._-]+");

    Predicate<LogEntry> compile() {
        if (name == null || name.length() > 100 || !NAME.matcher(name).matches() || query == null || query.isBlank()
                || query.length() > 1024 || groups == null || groups.size() > 4 || measure == null && percentiles) {
            throw new IllegalArgumentException("Invalid log metric definition");
        }
        if (measure != null) {
            key(measure);
        }
        var labels = new HashSet<String>();
        for (String group : groups) {
            String label = label(group);
            if (label.startsWith("hertzbeat_") || label.startsWith("greptime_") || OtlpMetricSemanticLabels.isWorkspaceIdentifier(label)
                    || !labels.add(label)) {
                throw new IllegalArgumentException("Duplicate or reserved log metric dimension");
            }
        }
        return "*".equals(query.trim()) ? entry -> true : LogSearchEvaluator.compile(LogSearchParser.parse(query));
    }

    List<String> outputNames() {
        if (measure == null) {
            return List.of(name);
        }
        // Greptime's Prometheus naming normalizes repeated underscores. Reserve the full family on creation.
        return List.of("count", "min", "max", "sum", "avg", "p50", "p75", "p90", "p95", "p99")
                .stream().map(suffix -> name + "_" + suffix).toList();
    }

    Map<String, String> labels(LogEntry entry) {
        var tags = new TreeMap<String, String>();
        for (String group : groups) {
            Object raw = value(entry, group);
            if (raw instanceof String || raw instanceof Number || raw instanceof Boolean) {
                tags.put(label(group), raw.toString());
            }
        }
        return tags;
    }

    Double amount(LogEntry entry) {
        if (measure == null) {
            return 1.0;
        }
        Object raw = value(entry, measure);
        return raw instanceof Number n && Double.isFinite(n.doubleValue()) ? n.doubleValue() : null;
    }

    private static Object value(LogEntry entry, String field) {
        var values = field.startsWith("@") ? entry.getAttributes() : entry.getResource();
        return values == null ? null : values.get(key(field));
    }

    private static String label(String field) {
        String name = SEPARATORS.matcher(key(field)).replaceAll("_").toLowerCase(java.util.Locale.ROOT);
        return name.endsWith("_") ? name.substring(0, name.length() - 1) : name;
    }

    private static String key(String field) {
        if (field == null || !FIELD.matcher(field).matches()) {
            throw new IllegalArgumentException("Use @attribute or resource.attribute");
        }
        return field.startsWith("@") ? field.substring(1) : field.substring("resource.".length());
    }
}
