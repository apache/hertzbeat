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

package org.apache.hertzbeat.collector.mysql.r2dbc;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class SqlGuardTest {

    private final SqlGuard sqlGuard = new SqlGuard();

    @Test
    void shouldNormalizeTrailingSemicolon() {
        assertEquals("SELECT 1", sqlGuard.normalizeAndValidate("SELECT 1;"));
    }

    @Test
    void shouldAllowShowStatement() {
        assertEquals("SHOW VARIABLES LIKE 'version%'", sqlGuard.normalizeAndValidate("SHOW VARIABLES LIKE 'version%'"));
    }

    @Test
    void shouldRejectWriteStatement() {
        assertThrows(IllegalArgumentException.class, () -> sqlGuard.normalizeAndValidate("DELETE FROM test"));
    }

    @Test
    void shouldRejectMultipleStatements() {
        assertThrows(IllegalArgumentException.class, () -> sqlGuard.normalizeAndValidate("SELECT 1; SELECT 2"));
    }

    @Test
    void shouldRejectComments() {
        assertThrows(IllegalArgumentException.class, () -> sqlGuard.normalizeAndValidate("SELECT 1 -- comment"));
    }

    @Test
    void shouldRejectForbiddenKeywordAfterBackslashEscapedQuote() {
        assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT '\\'', CALL evil()"));
        assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT '\\'', DELETE FROM test"));
        assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT \"\\\"\", DELETE FROM test"));
    }

    @Test
    void shouldRejectForbiddenKeywordAfterEscapedBackslashBeforeClosingQuote() {
        assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT '\\\\', DELETE FROM test"));
    }

    @Test
    void shouldAllowForbiddenKeywordInsideQuotedLiteralWithEscapes() {
        assertEquals("SELECT 'don\\'t delete'",
                sqlGuard.normalizeAndValidate("SELECT 'don\\'t delete'"));
        assertEquals("SELECT 'don''t delete'",
                sqlGuard.normalizeAndValidate("SELECT 'don''t delete'"));
        assertEquals("SELECT \"don\\\"t delete\"",
                sqlGuard.normalizeAndValidate("SELECT \"don\\\"t delete\""));
        assertEquals("SELECT \"say \"\"delete\"\"\"",
                sqlGuard.normalizeAndValidate("SELECT \"say \"\"delete\"\"\""));
        assertEquals("SELECT `col``delete` FROM test",
                sqlGuard.normalizeAndValidate("SELECT `col``delete` FROM test"));
    }

    @Test
    void shouldRejectUnterminatedQuotedLiteral() {
        IllegalArgumentException singleQuote = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT 'unterminated"));
        assertTrue(singleQuote.getMessage().contains("unterminated"));
        IllegalArgumentException doubleQuote = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT \"unterminated"));
        assertTrue(doubleQuote.getMessage().contains("unterminated"));
        IllegalArgumentException backtick = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT `unterminated"));
        assertTrue(backtick.getMessage().contains("unterminated"));
        IllegalArgumentException trailingBackslash = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT 'abc\\"));
        assertTrue(trailingBackslash.getMessage().contains("unterminated"));
    }

    @Test
    void shouldNotTreatBackslashAsEscapeInBacktickIdentifiers() {
        IllegalArgumentException exception = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT `col\\`, DELETE FROM test"));
        assertTrue(exception.getMessage().contains("read-only"));
    }

    @Test
    void shouldRejectForbiddenKeywordUnderAlternativeSqlModes() {
        IllegalArgumentException ansiQuotes = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate(
                        "SELECT \"a\\\" FROM t WHERE x = 1 FOR UPDATE UNION SELECT '\" \\''"));
        assertTrue(ansiQuotes.getMessage().contains("read-only"));
        IllegalArgumentException ansiQuotesSubquery = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate(
                        "SELECT label AS \"a\\\" FROM sample_metrics "
                                + "WHERE id = (SELECT id FROM sample_metrics WHERE id = 1 FOR UPDATE) "
                                + "AND label != '\" \\''"));
        assertTrue(ansiQuotesSubquery.getMessage().contains("read-only"));
        IllegalArgumentException noBackslashEscapes = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate(
                        "SELECT 'a\\' FOR UPDATE UNION SELECT ' , '\\' , '"));
        assertTrue(noBackslashEscapes.getMessage().contains("read-only"));
    }

    @Test
    void shouldFailClosedOnModeAmbiguousTrailingBackslashLiterals() {
        IllegalArgumentException singleQuotedPath = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT 'C:\\' AS label"));
        assertTrue(singleQuotedPath.getMessage().contains("unterminated"));
        IllegalArgumentException doubleQuotedIdentifier = assertThrows(IllegalArgumentException.class,
                () -> sqlGuard.normalizeAndValidate("SELECT label AS \"a\\\" FROM sample_metrics"));
        assertTrue(doubleQuotedIdentifier.getMessage().contains("unterminated"));
    }
}
