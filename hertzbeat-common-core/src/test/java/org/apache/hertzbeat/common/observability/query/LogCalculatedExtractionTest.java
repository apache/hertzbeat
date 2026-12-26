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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.junit.jupiter.api.Test;

class LogCalculatedExtractionTest {

    @Test
    void acceptsUnderscoresWithinBoundedCaptureNames() {
        var compiled = LogCalculatedExtraction.compile("grok", "^%{notSpace:audit_token}$");

        assertEquals("audit_token", compiled.groups().getFirst().name());
        assertThrows(LogCalculatedFormula.ValidationException.class,
                () -> LogCalculatedExtraction.compile("grok", "^%{notSpace:9audit_token}$"));
        assertThrows(LogCalculatedFormula.ValidationException.class,
                () -> LogCalculatedExtraction.compile("grok", "^%{notSpace:a" + "x".repeat(64) + "}$"));
    }

    @Test
    void acceptsAnOrdinaryGrokRuleAndPreservesExplicitAnchors() {
        String rule = "country=%{word:country} duration=%{integer:duration}ms status=%{data:status}";
        var plain = LogCalculatedExtraction.compile("grok", rule);
        assertEquals(LogCalculatedExtraction.compile("grok", "^" + rule + "$"), plain);
        assertEquals("number", plain.groups().get(1).type());
        assertEquals("status", plain.groups().getLast().name());
    }

    @Test
    void keepsMultilineFlagsInCapturedOutput() {
        for (String flags : List.of("(?s)", "(?m)", "(?ms)", "(?s)(?m)")) {
            var compiled = LogCalculatedExtraction.compile("regex", flags + "^(?<line>first).*(?<ending>last)$");
            assertEquals(flags + "^(?:first).*(?P<ending>last)$",
                    LogCalculatedExtraction.capturePattern(compiled, compiled.groups().getLast()));
        }
        assertThrows(LogCalculatedFormula.ValidationException.class,
                () -> LogCalculatedExtraction.compile("regex", "unflagged(?s)(?<ending>last)"));
    }
}
