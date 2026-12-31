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
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertThrows;

class MetricGroupFormulaValidationTest {
    @Test
    void allowsOnlyTheDocumentedUnaryGroupFunctionsInMetricPlans() {
        for (String name : Set.of("count_nonzero", "count_nonzero_finite", "count_not_null", "exclude_null")) {
            ArithmeticFormulaValidator.validateMetric(name + "(a)", Set.of("a"));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(name + "(a)", Set.of("a")));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(name + "(a,b)", Set.of("a", "b")));
        }
        ArithmeticFormulaValidator.validateMetric("count_not_null(exclude_null(hour_before(a)))", Set.of("a"));
    }
}
