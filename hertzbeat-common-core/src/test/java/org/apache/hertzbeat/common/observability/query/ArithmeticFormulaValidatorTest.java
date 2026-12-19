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

import static org.junit.jupiter.api.Assertions.assertThrows;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ArithmeticFormulaValidatorTest {
    @Test
    void checksCalendarUnitsAndTimeZonesForStoredMetricDocuments() {
        for (String args : Set.of("\"-1mo\", \"America/New_York\"", "\"-2w\",\"Australia/Lord_Howe\"", "\"-3d\",\"UTC\"",
                "\"-1d\",\"america/new_york\"", "\"-1w\",\"US/Eastern\"")) {
            String formula = "calendar_shift(a," + args + ")";
            ArithmeticFormulaValidator.validateMetric(formula, Set.of("a"));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(formula, Set.of("a")));
        }
        for (String args : Set.of("\"1d\",\"UTC\"", "\"-0d\",\"UTC\"", "\"-1m\",\"UTC\"", "\"-2d\",\"Mars/Nowhere\"",
                "\"-1mo\",\"+05:30\"", "-1,\"UTC\"")) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric("calendar_shift(a," + args + ")", Set.of("a")));
        }
    }

    @Test
    void acceptsElapsedComparisonsOnlyInMetricDocuments() {
        for (String source : Set.of("timeshift(a, -97)", "a-hour_before(a)", "day_before(a)", "week_before(a)", "month_before(a)")) {
            ArithmeticFormulaValidator.validateMetric(source, Set.of("a"));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(source, Set.of("a")));
        }
        for (String source : Set.of("timeshift(a,97)", "timeshift(a,-0)", "timeshift(a,-2.5)", "timeshift(a,-b)",
                "timeshift(a,-9007199254741)", "hour_before(a,4)")) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(source, Set.of("a", "b")));
        }
    }

    @Test
    void validatesTheDocumentedSmoothingNamesAndArityForMetricPlans() {
        for (String name : Set.of("autosmooth", "ewma_1", "ewma_3", "ewma_5", "ewma_7", "ewma_10", "ewma", "ewma_20",
                "median", "median_3", "median_5", "median_7", "median_9")) {
            ArithmeticFormulaValidator.validateMetric(name + "(a)", Set.of("a"));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(name + "(a)", Set.of("a")));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(name + "(a,3)", Set.of("a")));
        }
        for (String invalid : Set.of("ewma_2(a)", "median_4(a)", "ewma()", "median(a+b)")) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(invalid, Set.of("a")));
        }
    }

    @Test
    void acceptsRateFunctionsOnlyInMetricFormulas() {
        for (String function : Set.of("per_second", "per_minute", "per_hour", "dt", "diff", "monotonic_diff", "derivative", "throughput")) {
            String expression = "abs(" + function + "(a))";
            ArithmeticFormulaValidator.validateMetric(expression, Set.of("a"));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(expression, Set.of("a")));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(function + "(a,b)", Set.of("a", "b")));
        }
    }

    @Test
    void retainsBoundedGrammarAndRejectsOtherReferences() {
        ArithmeticFormulaValidator.validate("100*b/a+pow(abs(a),2)+log2(a)+log10(maximum(a,b))", Set.of("a", "b"));
        for (String source : new String[] {"", " ", "a+c", "pow(a)", "log2(a,b)", "a;exit()", "a".repeat(257),
                "(".repeat(25) + "a" + ")".repeat(25)}) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(source, Set.of("a", "b")));
        }
    }
}
