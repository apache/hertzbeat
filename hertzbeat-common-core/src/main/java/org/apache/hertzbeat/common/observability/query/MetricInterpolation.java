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

/** Physical-stream interpolation followed by optional zero filling of the aggregated group. */
public record MetricInterpolation(String method, int seconds, boolean defaultZero) {
    private static final String ARGUMENTS = "(['\"]?)(linear|last|zero|null)\\2\\s*(?:,\\s*(0|[1-9]\\d{0,2})\\s*)?\\)";
    private static final Pattern CALL = formula("fill\\s*\\(\\s*([a-z])\\s*,\\s*" + ARGUMENTS);
    private static final Pattern MODIFIER = formula("([a-z])\\s*\\.\\s*fill\\s*\\(\\s*" + ARGUMENTS);
    private static final Pattern WRAPPER = formula("default_zero\\s*\\(\\s*");
    private static final Pattern REF = Pattern.compile("([a-z])");
    private static final Pattern CLOSE = formula("\\s*\\)");
    private static final Pattern WIRE = Pattern.compile("rollup_interpolation_v1:(fill|default_zero):(auto|linear|last|zero|null):(0|[1-9]\\d{0,2}):(.+)");

    private static Pattern formula(String pattern) {
        return Pattern.compile(pattern.replace("\\s", "[\\x09-\\x0D\\p{Z}\\uFEFF]"));
    }

    /** A validated source reference and its exclusive end in the formula. */
    public record Operand(String source, int end) { }

    /** Reads one interpolation operand inside a Metrics expression. */
    public static Operand operand(String source, int start) {
        var wrapper = match(WRAPPER, source, start);
        int offset = wrapper == null ? start : wrapper.end();
        var fill = match(CALL, source, offset);
        if (fill == null) { fill = match(MODIFIER, source, offset); }
        var ref = fill == null && wrapper != null ? match(REF, source, offset) : fill;
        if (ref == null || fill != null && fill.group(4) != null && Integer.parseInt(fill.group(4)) > 600) { return null; }
        if (wrapper == null) { return new Operand(ref.group(1), ref.end()); }
        var close = match(CLOSE, source, ref.end());
        return close == null ? null : new Operand(ref.group(1), close.end());
    }

    private static Matcher match(Pattern pattern, String source, int start) {
        var matcher = pattern.matcher(source).region(start, source.length());
        return matcher.lookingAt() ? matcher : null;
    }

    /** Interpolation options with the source's underlying time control. */
    public record Request(MetricInterpolation spec, String temporal) { }

    /** Parses the scoped metrics console control. */
    public static Request read(String value) {
        if (value == null || !value.startsWith("rollup_interpolation_v1:")) { return null; }
        var match = WIRE.matcher(value);
        if (value.length() > 2200 || !match.matches()) { throw new IllegalArgumentException("Invalid interpolation"); }
        int limit = Integer.parseInt(match.group(3));
        boolean zero = "default_zero".equals(match.group(1));
        if (limit > 600 || !zero && "auto".equals(match.group(2))) { throw new IllegalArgumentException("Invalid interpolation"); }
        return new Request(new MetricInterpolation(match.group(2), limit, zero), match.group(4));
    }
}
