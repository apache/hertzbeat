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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import org.junit.jupiter.api.Test;

/**
 * test case for {@link StrBuffer}
 */

class StrBufferTest {

    private static final String POSITIVE_INF = "+inf";
    private static final String NEGATIVE_INF = "-inf";
    private static final long POSITIVE_INF_VALUE = 0x7FF0000000000000L;
    private static final long NEGATIVE_INF_VALUE = 0xFFF0000000000000L;

    @Test
    void testRead() {

        StrBuffer buffer = new StrBuffer("hello");

        assertEquals('h', buffer.read());
        assertEquals('e', buffer.read());
        assertEquals('l', buffer.read());
        assertEquals('l', buffer.read());
        assertEquals('o', buffer.read());
        assertThrows(IndexOutOfBoundsException.class, buffer::read);
    }

    @Test
    void testRollback() {

        StrBuffer buffer = new StrBuffer("hello");

        assertEquals('h', buffer.read());
        buffer.rollback();
        assertEquals('h', buffer.read());
        buffer.read();
        buffer.read();
        buffer.rollback();
        assertEquals('l', buffer.read());
    }

    @Test
    void testCharAt() {

        StrBuffer buffer = new StrBuffer("hello");

        assertEquals('h', buffer.charAt(0));
        assertEquals('e', buffer.charAt(1));
        assertEquals('l', buffer.charAt(2));
        assertEquals('l', buffer.charAt(3));
        assertEquals('o', buffer.charAt(4));
        assertThrows(IndexOutOfBoundsException.class, () -> buffer.charAt(5));
    }

    @Test
    void testToStr() {

        StrBuffer buffer = new StrBuffer("hello");

        assertEquals("hello", buffer.toStr());
        buffer.read();
        assertEquals("ello", buffer.toStr());
    }

    @Test
    void testToDouble() {

        StrBuffer buffer = new StrBuffer("123.45");
        assertEquals(123.45, buffer.toDouble());

        buffer = new StrBuffer("+inf");
        assertEquals(Double.POSITIVE_INFINITY, buffer.toDouble());

        buffer = new StrBuffer("-inf");
        assertEquals(Double.NEGATIVE_INFINITY, buffer.toDouble());
    }

    @Test
    void testToLong() {

        StrBuffer buffer = new StrBuffer("12345");
        assertEquals(12345L, buffer.toLong());

        buffer = new StrBuffer("+inf");
        assertEquals(POSITIVE_INF_VALUE, buffer.toLong());

        buffer = new StrBuffer("-inf");
        assertEquals(NEGATIVE_INF_VALUE, buffer.toLong());
    }

    @Test
    void testSkipBlankTabs() {

        StrBuffer buffer = new StrBuffer("  \t  hello  \t  ");
        buffer.skipBlankTabs();
        assertEquals("hello", buffer.toStr());
    }

    @Test
    void testIsEmpty() {

        StrBuffer buffer = new StrBuffer("");
        assertTrue(buffer.isEmpty());

        buffer = new StrBuffer("  \t  ");
        buffer.skipBlankTabs();
        assertTrue(buffer.isEmpty());

        buffer = new StrBuffer("hello");
        assertFalse(buffer.isEmpty());
    }

    @Test
    void testParseLong() {

        assertEquals(12345L, StrBuffer.parseLong("12345"));
        assertEquals(POSITIVE_INF_VALUE, StrBuffer.parseLong(POSITIVE_INF));
        assertEquals(NEGATIVE_INF_VALUE, StrBuffer.parseLong(NEGATIVE_INF));
    }

    @Test
    void testParseLongPreservesIntegerPrecision() {
        assertEquals(9_007_199_254_740_993L, StrBuffer.parseLong("9007199254740993"));
        assertEquals(-9_007_199_254_740_993L, new StrBuffer("-9007199254740993").toLong());
        assertEquals(Long.MAX_VALUE - 1, StrBuffer.parseLong("9223372036854775806"));
        assertEquals(-12L, StrBuffer.parseLong("-12.75"));
        assertEquals(1200L, StrBuffer.parseLong("1.2e3"));
    }

    @Test
    void testParseDouble() {

        assertEquals(123.45, StrBuffer.parseDouble("123.45"));
        assertEquals(Double.POSITIVE_INFINITY, StrBuffer.parseDouble("+inf"));
        assertEquals(Double.NEGATIVE_INFINITY, StrBuffer.parseDouble("-inf"));
    }

}
