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

import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** The two peer-outlier algorithms and their magnitude-scaled forms. */
public record MetricOutliers(String algorithm, double tolerance, Double percentage) implements MetricWindowSelection {
    private static final String PREFIX = "outliers_v1:";
    private static final String NAME = "(?i:mad|dbscan|scaledmad|scaleddbscan)";
    private static final String NUMBER = "(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?";
    private static final String SPACE = "[\\x09-\\x0D\\p{Z}\\uFEFF]*";
    private static final Pattern FORMULA = Pattern.compile(SPACE + "outliers" + SPACE + "\\(" + SPACE + "([a-z])" + SPACE + "," + SPACE
            + "(['\"])(" + NAME + ")\\2" + SPACE + "," + SPACE + "(" + NUMBER + ")" + SPACE + "(?:," + SPACE + "(" + NUMBER + ")" + SPACE + ")?\\)" + SPACE);
    private static final Pattern WIRE = Pattern.compile(PREFIX + "(" + NAME + "):(" + NUMBER + "):(" + NUMBER + "|none):(.+)");
    private static final Set<String> ALGORITHMS = Set.of("mad", "dbscan", "scaledmad", "scaleddbscan");

    /** MAD takes a percentage; DBSCAN operates on whole-series distances. */
    public MetricOutliers {
        algorithm = algorithm.toLowerCase(Locale.ROOT);
        if (!ALGORITHMS.contains(algorithm) || !Double.isFinite(tolerance) || tolerance <= 0
                || algorithm.endsWith("mad") != (percentage != null)
                || percentage != null && (!Double.isFinite(percentage) || percentage < 0 || percentage > 100)) {
            throw new IllegalArgumentException("Invalid peer outlier parameters");
        }
    }

    @Override
    public int limit() {
        return MAX_GROUPS;
    }

    @Override
    public String control(String temporal) {
        return PREFIX + algorithm + ":" + tolerance + ":" + (percentage == null ? "none" : percentage) + ":" + temporal;
    }

    /** Validate a complete Metrics formula before persisting its source reference. */
    static String formulaSource(String expression) {
        if (!expression.contains("outliers")) { return null; }
        var match = FORMULA.matcher(expression);
        if (!match.matches()) { return null; }
        parse(match.group(3), match.group(4), match.group(5));
        return match.group(1);
    }

    static MetricWindowSelection.Request read(String control) {
        if (control == null || !control.startsWith(PREFIX)) { return null; }
        var match = WIRE.matcher(control);
        if (!match.matches()) { throw new IllegalArgumentException("Invalid peer outlier request"); }
        return new MetricWindowSelection.Request(parse(match.group(1), match.group(2), match.group(3)), match.group(4));
    }

    private static MetricOutliers parse(String name, String tolerance, String percentage) {
        return new MetricOutliers(name, Double.parseDouble(tolerance), percentage == null || "none".equals(percentage) ? null : Double.valueOf(percentage));
    }
}
