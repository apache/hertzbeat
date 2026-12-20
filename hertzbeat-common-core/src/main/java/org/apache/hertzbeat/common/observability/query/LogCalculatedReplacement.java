/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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

import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

/** A checked log regex replacement with its native template and conservative output size. */
public record LogCalculatedReplacement(String template, int captures, int literalBytes) {

    static LogCalculatedReplacement parse(String pattern, String value) {
        var names = new HashSet<String>();
        int groups = groups(pattern, names);
        var template = new StringBuilder();
        var literal = new StringBuilder();
        int captures = 0;
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (ch == '\\' && value.startsWith("$", i + 1)) {
                template.append("$$");
                literal.append('$');
                i++;
            } else if (ch != '$') {
                template.append(ch);
                literal.append(ch);
            } else {
                int start = ++i;
                if (i < value.length() && value.charAt(i) == '{') {
                    i = value.indexOf('}', i + 1);
                    if (i < 0 || !names.contains(value.substring(start + 1, i))) { throw invalid(); }
                    template.append('$').append(value, start, i + 1);
                } else {
                    if (i >= value.length() || value.charAt(i) < '1' || value.charAt(i) > '9'
                            || value.charAt(i) - '0' > groups || i + 1 < value.length()
                            && (Character.isLetterOrDigit(value.charAt(i + 1)) || value.charAt(i + 1) == '_')) { throw invalid(); }
                    template.append('$').append('{').append(value.charAt(i)).append('}');
                }
                captures++;
            }
        }
        return new LogCalculatedReplacement(template.toString(), captures, literal.toString().getBytes(StandardCharsets.UTF_8).length);
    }

    private static int groups(String pattern, Set<String> names) {
        int groups = 0;
        boolean inClass = false;
        for (int i = 0; i < pattern.length(); i++) {
            char ch = pattern.charAt(i);
            if (ch == '\\') { i++; }
            else if (ch == '[') { inClass = true; }
            else if (ch == ']') { inClass = false; }
            else if (ch == '(' && !inClass) {
                if (!pattern.startsWith("?", i + 1)) { groups++; }
                else if (pattern.startsWith("(?P<", i) || pattern.startsWith("(?<", i)) {
                    int start = pattern.indexOf('<', i) + 1;
                    int end = pattern.indexOf('>', start);
                    if (end > start) { names.add(pattern.substring(start, end)); }
                    groups++;
                }
            }
        }
        return groups;
    }

    LogCalculatedFormula.Expansion expansion(LogCalculatedFormula.Expansion input, int limit) {
        // Disjoint matches consume at most one copy of the input per referenced capture.
        // An empty pattern may insert one literal per character plus one at the end.
        var captured = input.times(1 + captures);
        long bounded = (long) limit * literalBytes;
        if (limit > 0 && bounded <= 16384) {
            return captured.plus(new LogCalculatedFormula.Expansion((int) bounded, 0));
        }
        return captured.plus(input.times(literalBytes)).plus(new LogCalculatedFormula.Expansion(literalBytes, 0));
    }

    private static LogCalculatedFormula.ValidationException invalid() {
        return new LogCalculatedFormula.ValidationException("invalid_pattern", "calculatedFields");
    }
}
