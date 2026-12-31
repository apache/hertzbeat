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

class MetricAnomaliesTest {
    private static final Set<String> SOURCES = Set.of("a", "b");

    @Test
    void savesSupportedHistoricalBands() {
        for (String value : new String[]{"anomalies(a, 'basic', .25)", "anomalies(a, 'agile', 2)",
                "anomalies(b, 'robust', 1.5, seasonality='hourly')"}) {
            assertDoesNotThrow(() -> ArithmeticFormulaValidator.validateMetric(value, SOURCES));
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validate(value, SOURCES));
        }
    }

    @Test
    void rejectsInvalidBoundsAndUnknownInputs() {
        for (String value : new String[]{"anomalies(c, 'basic', 2)", "anomalies(a, 'basic', 0)",
                "anomalies(a, 'agile', 1e999)", "anomalies(a, 'basic', 1, seasonality='daily')",
                "anomalies(b, 'robust', 1, seasonality='monthly')", "anomalies(abs(a), 'robust', 1)"}) {
            assertThrows(IllegalArgumentException.class, () -> ArithmeticFormulaValidator.validateMetric(value, SOURCES));
        }
    }
}
