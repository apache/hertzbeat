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

package org.apache.hertzbeat.common.observability.query;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;

/** Query-time lookup on one existing metric grouping tag. */
public record MetricReferenceJoin(String table, String type, String field, String column, List<String> columns) {
    public static final int MAX_COLUMNS = 200;
    private static final Pattern IDENTIFIER = Pattern.compile("[a-zA-Z_][a-zA-Z0-9_]{0,127}");
    private static final Pattern TABLE = Pattern.compile("[a-z][a-z0-9_]{0,63}");

    public MetricReferenceJoin {
        if (!validTable(table) || !("left".equals(type) || "inner".equals(type)) || !validTag(field) || !validTag(column)
                || columns == null || columns.isEmpty() || columns.size() > MAX_COLUMNS
                || !columns.stream().allMatch(MetricReferenceJoin::validTag) || new HashSet<>(columns).size() != columns.size()) {
            throw invalid();
        }
        columns = List.copyOf(columns);
    }

    /** Stable workspace table identifier. */
    public static boolean validTable(String value) {
        return value != null && TABLE.matcher(value).matches();
    }

    /** User metadata must never replace a reserved metric or workspace label. */
    public static boolean validTag(String value) {
        return value != null && IDENTIFIER.matcher(value).matches() && !value.startsWith("__")
                && !"hertzbeat_workspace_id".equals(value);
    }

    /** Declared output dimensions may repeat the join key itself when it is the same column. */
    public void requireGrouping(String groupBy) {
        Set<String> groups = new HashSet<>();
        if (groupBy != null) {
            Arrays.stream(groupBy.split(",")).map(String::trim).forEach(groups::add);
        }
        if (!groups.contains(field) || columns.stream().anyMatch(name -> groups.contains(name) && !(name.equals(field) && name.equals(column)))) {
            throw invalid();
        }
    }

    /** Validate the same closed object in console requests and saved panels. */
    public static MetricReferenceJoin read(JsonNode node) {
        if (node == null || !node.isObject() || node.size() != 5 || !node.path("columns").isArray()
                || node.path("columns").size() > MAX_COLUMNS) {
            throw invalid();
        }
        return new MetricReferenceJoin(text(node.path("table")), text(node.path("type")), text(node.path("field")),
                text(node.path("column")), node.path("columns").valueStream().map(MetricReferenceJoin::text).toList());
    }

    private static String text(JsonNode node) {
        if (!node.isString()) {
            throw invalid();
        }
        return node.stringValue();
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid_metric_reference_join");
    }
}
