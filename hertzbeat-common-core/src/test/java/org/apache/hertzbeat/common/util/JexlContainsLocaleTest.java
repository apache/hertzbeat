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

package org.apache.hertzbeat.common.util;

import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.junit.jupiter.api.parallel.Resources;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * Case-insensitive alert expressions must not depend on the server locale.
 */
@ResourceLock(Resources.LOCALE)
class JexlContainsLocaleTest {

    @ParameterizedTest
    @ValueSource(strings = {"en-US", "tr-TR"})
    void evaluatesCaseInsensitiveContainsWithTheConfiguredExpressionEngine(String languageTag) {
        Locale original = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag(languageTag));
            assertEquals(true, JexlExpressionRunner.evaluate(
                    "contains(message, 'disk')", Map.of("message", "DISK FAILURE")));
            assertEquals(false, JexlExpressionRunner.evaluate(
                    "contains(message, 'memory')", Map.of("message", "DISK FAILURE")));
        } finally {
            Locale.setDefault(original);
        }
    }
}
