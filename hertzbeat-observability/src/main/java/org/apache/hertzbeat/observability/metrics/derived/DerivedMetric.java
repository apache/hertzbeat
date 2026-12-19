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

package org.apache.hertzbeat.observability.metrics.derived;

import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.observability.query.ArithmeticFormulaValidator;

/** A workspace definition over one or two native scalar metric queries. */
public record DerivedMetric(String a, String b, String formula) {
    private static final Pattern NAME = Pattern.compile("derived\\.[a-z][a-z0-9_]{0,79}");
    private static final Pattern METRIC = Pattern.compile("[A-Za-z_:][A-Za-z0-9_:]{0,254}");
    private static final Pattern LEADING_ZEROES = Pattern.compile("(?<![0-9.])0+(?=[0-9])");
    private static final Pattern REFERENCE = Pattern.compile("[ab]");

    /** Resolve against the owner of the read, including scheduled reads without an HTTP session. */
    @FunctionalInterface
    public interface Source {
        DerivedMetric find(String workspace, String name);
    }

    /** Dotted logical names occupy a namespace outside native PromQL table identifiers. */
    public static boolean named(String name) {
        return name != null && NAME.matcher(name).matches();
    }

    public DerivedMetric {
        if (a == null || !METRIC.matcher(a).matches() || b != null && !METRIC.matcher(b).matches()
                || formula == null || formula.length() > 256 || !formula.matches("[ab0-9.+*/() \\-]+")
                || REFERENCE.matcher(formula).results().count() > 8) {
            throw new IllegalArgumentException("Invalid derived metric definition");
        }
        Set<String> operands = b == null ? Set.of("a") : Set.of("a", "b");
        if (!ArithmeticFormulaValidator.referencesUsed(formula, operands).equals(operands)) {
            throw new IllegalArgumentException("Every declared metric must occur in the formula");
        }
    }

    /** Bind only validated operand tokens to server-generated, workspace-scoped selectors. */
    public String expression(Function<String, String> scopedQuery) {
        String first = scopedQuery.apply(a);
        var operands = b == null ? Map.of("a", first) : Map.of("a", first, "b", scopedQuery.apply(b));
        // The formula editor reads decimal numbers. PromQL also recognizes octal integer literals.
        String decimalFormula = LEADING_ZEROES.matcher(formula).replaceAll("");
        String query = REFERENCE.matcher(decimalFormula).replaceAll(match -> Matcher.quoteReplacement("(" + operands.get(match.group()) + ")"));
        if (query.length() > 8192) {
            throw new IllegalArgumentException("Derived metric query exceeds the expression budget");
        }
        return query;
    }
}
