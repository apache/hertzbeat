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

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Input representation requested for a declared metric, with its original temporal control. */
public record MetricTypeModifier(boolean rate, String temporal) {
    private static final String PREFIX = "rollup_type_v1:";
    private static final Pattern CONTROL = Pattern.compile(PREFIX + "(as_count|as_rate):(.+)");
    private static final Pattern SOURCE = Pattern.compile(("(?:(?:as_count|as_rate|weighted)\\s*\\(\\s*([a-z])\\s*\\)"
            + "|([a-z])\\s*\\.\\s*(?:as_count|as_rate|weighted)\\s*\\(\\s*\\))").replace("\\s", "[\\x09-\\x0D\\p{Z}\\uFEFF]"));

    static Matcher operand(String text, int position) {
        var matcher = SOURCE.matcher(text).region(position, text.length());
        return matcher.lookingAt() ? matcher : null;
    }

    /** Parses an internal source modifier on a scoped console read. */
    public static MetricTypeModifier read(String control) {
        if (control == null || !control.startsWith(PREFIX)) { return null; }
        var matcher = CONTROL.matcher(control);
        if (control.length() > 2200 || !matcher.matches()) { throw new IllegalArgumentException("Invalid metric type modifier"); }
        return new MetricTypeModifier("as_rate".equals(matcher.group(1)), matcher.group(2));
    }
}
