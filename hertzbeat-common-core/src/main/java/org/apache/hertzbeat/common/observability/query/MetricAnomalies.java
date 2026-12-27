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

import java.util.regex.Pattern;

/** Recognizes the historical anomaly-band form accepted by the Metrics graph editor. */
final class MetricAnomalies {
    private static final String SPACE = "[\\x09-\\x0D\\p{Z}\\uFEFF]*";
    private static final String NUMBER = "(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?";
    private static final Pattern FORMULA = Pattern.compile(SPACE + "anomalies" + SPACE + "\\(" + SPACE + "([a-z])" + SPACE + "," + SPACE
            + "(['\"])(basic|agile|robust)\\2" + SPACE + "," + SPACE + "(" + NUMBER + ")" + SPACE
            + "(?:," + SPACE + "seasonality" + SPACE + "=" + SPACE + "(['\"])(hourly|daily|weekly)\\5" + SPACE + ")?\\)" + SPACE);

    private MetricAnomalies() { }

    static String formulaSource(String expression) {
        var match = FORMULA.matcher(expression);
        if (!match.matches() || "basic".equals(match.group(3)) && match.group(6) != null) { return null; }
        double bounds = Double.parseDouble(match.group(4));
        return Double.isFinite(bounds) && bounds > 0 ? match.group(1) : null;
    }
}
