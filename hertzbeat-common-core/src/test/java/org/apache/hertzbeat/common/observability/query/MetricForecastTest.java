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

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;
import java.util.Set;
import org.junit.jupiter.api.Test;

class MetricForecastTest {
    private static final Set<String> SOURCES = Set.of("a", "b");

    @Test
    void storesSupportedForecastsWithKnownSources() {
        for (String formula : new String[]{"forecast(a, 'linear', 2)", "forecast(b, 'seasonal', 1.5)",
                "forecast(a, 'seasonal', 1, seasonality='weekly')"}) {
            assertDoesNotThrow(() -> ArithmeticFormulaValidator.validateMetric(formula, SOURCES));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(formula, SOURCES));
        }
    }

    @Test
    void rejectsInvalidForecastSettingsAndOperands() {
        for (String formula : new String[]{"forecast(c, 'linear', 1)", "forecast(a, 'seasonal', 0.5)",
                "forecast(a, 'linear', 1, seasonality='daily')", "forecast(b, 'seasonal', 1, seasonality='monthly')",
                "forecast(cumsum(a), 'linear', 2)", "2 * forecast(a, 'linear', 2)"}) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(formula, SOURCES));
        }
    }
}
