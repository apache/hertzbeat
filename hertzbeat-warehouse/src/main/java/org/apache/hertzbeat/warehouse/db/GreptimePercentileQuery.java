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

package org.apache.hertzbeat.warehouse.db;

import java.util.List;
import java.util.regex.Pattern;

/** A named histogram operand emitted by Metrics. Its complete scoped PromQL is sent back to its provider. */
record GreptimePercentileQuery(String metric, double quantile, String operand) {
    private static final String IDENTIFIER = "[a-zA-Z_][a-zA-Z0-9_]*";
    private static final String QUOTED = "\"(?:[^\"\\\\]++|\\\\.)*+\"";
    // Quoted label values can contain Unicode line separators. The full selector grammar below validates each operand.
    private static final String EXPRESSION = "(?<value>(?s:.+))";
    private static final Pattern GRAPH = Pattern.compile("histogram_quantile\\((0\\.\\d+), (sum by \\(("
            + IDENTIFIER + "(?:, " + IDENTIFIER + ")*)\\) \\(" + EXPRESSION + "\\))\\)");
    private static final Pattern SELECTOR = Pattern.compile("\\{hertzbeat_workspace_id=" + QUOTED + ", __name__=\"([a-zA-Z_:][a-zA-Z0-9_:]*)\""
            + "(?:, " + IDENTIFIER + "(?:=~|!~|!=|=)" + QUOTED + ")*+\\}");
    private static final String OFFSET = "(?: offset [1-9]\\d*s)?";
    private static final String TERM = "(?:\0" + OFFSET + "|(?:rate|increase|delta|(?:sum|avg|min|max|count)_over_time)\\(\0\\[[1-9]\\d*[smhd]]" + OFFSET + "\\))";
    private static final Pattern OPERAND = Pattern.compile(TERM + "|\\(" + TERM + "(?: or " + TERM + ")++\\)");

    static GreptimePercentileQuery parse(String expression) {
        if (expression == null || !expression.startsWith("histogram_quantile(")) {
            return null;
        }
        var graph = GRAPH.matcher(expression);
        if (!graph.matches() || !List.of(graph.group(3).split(", ")).contains("__name__")) {
            return null;
        }
        var selector = SELECTOR.matcher(graph.group(4));
        String metric = null;
        var syntax = new StringBuilder();
        while (selector.find()) {
            if (metric != null && !metric.equals(selector.group(1))) {
                return null;
            }
            metric = selector.group(1);
            selector.appendReplacement(syntax, "\0");
        }
        selector.appendTail(syntax);
        if (metric == null || metric.endsWith("_bucket") || graph.group(4).indexOf('\0') >= 0
                || !OPERAND.matcher(syntax).matches()) {
            return null;
        }
        return new GreptimePercentileQuery(metric, Double.parseDouble(graph.group(1)), graph.group(2));
    }
}
