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

import java.util.Set;
import java.util.regex.Pattern;

/** A window-wide scalar series selection. Source aggregation and time controls are independent. */
public record MetricSeriesRank(int limit, String statistic, boolean ascending) implements MetricWindowSelection {
    private static final Pattern FORMULA_SPACE = Pattern.compile("[\\x09-\\x0D\\p{Z}\\uFEFF]+");
    private static final String STATS = "max|mean|min|sum|last|l2norm|area";
    private static final Pattern GENERAL = Pattern.compile(" *top\\s*\\(\\s*([a-z])\\s*,\\s*(5|10|25|50|100)\\s*,\\s*(['\"])(" + STATS
            + ")\\3\\s*,\\s*(['\"])(asc|desc)\\5\\s*\\) *");
    private static final Pattern SHORT = Pattern.compile(" *(top|bottom)(5|10|15|20)_(mean|min|max|last|area|l2norm)2?\\s*\\(\\s*([a-z])\\s*\\) *");
    private static final Pattern WIRE = Pattern.compile("rank_v1:(5|10|15|20|25|50|100):(" + STATS + "):(asc|desc):(.+)");
    private static final Set<Integer> COUNTS = Set.of(5, 10, 15, 20, 25, 50, 100);
    private static final Set<String> STATISTICS = Set.of(STATS.split("\\|"));

    /** Validates the public score and the count sets of the two spellings. */
    public MetricSeriesRank {
        if (!COUNTS.contains(limit) || !STATISTICS.contains(statistic) || (limit == 15 || limit == 20) && statistic.equals("sum")) {
            throw new IllegalArgumentException("Invalid series rank");
        }
    }

    /** Returns the source row for a complete standalone metric rank expression. */
    public static String formulaSource(String formula) {
        if (!formula.contains("top") && !formula.contains("bottom")) { return null; }
        String normalized = FORMULA_SPACE.matcher(formula).replaceAll(" ");
        var general = GENERAL.matcher(normalized);
        if (general.matches()) { return general.group(1); }
        var shorthand = SHORT.matcher(normalized);
        return shorthand.matches() ? shorthand.group(4) : null;
    }

    @Override
    public String control(String temporal) {
        return "rank_v1:" + limit + ":" + statistic + ":" + (ascending ? "asc:" : "desc:") + temporal;
    }

    /** The underlying time control is validated independently by the ordinary scoped reader. */
    public record Request(MetricSeriesRank rank, String temporal) {
        /** Reattaches the rank after normalizing the time control. */
        public String control(String normalized) {
            return rank.control(normalized);
        }
    }

    /** Parses the internal rank read requested by an authored formula. */
    public static Request read(String value) {
        if (value == null || !value.startsWith("rank_v1:")) { return null; }
        var wire = WIRE.matcher(value);
        if (!wire.matches()) { throw new IllegalArgumentException("Invalid series rank"); }
        return new Request(new MetricSeriesRank(Integer.parseInt(wire.group(1)), wire.group(2), wire.group(3).equals("asc")), wire.group(4));
    }
}
