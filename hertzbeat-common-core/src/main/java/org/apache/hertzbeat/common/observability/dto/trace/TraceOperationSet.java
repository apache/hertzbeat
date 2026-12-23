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

package org.apache.hertzbeat.common.observability.dto.trace;

import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.List;

/** Literal physical span_name selection. Never a raw attribute or filter-language clause. */
public record TraceOperationSet(String match, List<String> values) {
    public static final int MAX_VALUE_BYTES = 4096;
    public static final int MAX_TOTAL_VALUE_BYTES = 32768;

    public TraceOperationSet {
        if (!("include".equals(match) || "exclude".equals(match))
                || values == null
                || values.isEmpty()
                || values.size() > 100) {
            throw new IllegalArgumentException("Invalid operation set");
        }
        int bytes = 0;
        var distinct = new HashSet<String>();
        for (String value : values) {
            if (value == null || value.isEmpty() || !distinct.add(value)) {
                throw new IllegalArgumentException("Invalid operation literal");
            }
            validateUnicode(value);
            int length = value.getBytes(StandardCharsets.UTF_8).length;
            bytes += length;
            if (length > MAX_VALUE_BYTES || bytes > MAX_TOTAL_VALUE_BYTES) {
                throw new IllegalArgumentException("Operation literal budget exceeded");
            }
        }
        values = List.copyOf(values);
    }

    public static void validateUnicode(String value) {
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < 32 || c == 127 || Character.isLowSurrogate(c)) {
                throw new IllegalArgumentException("Invalid operation Unicode");
            }
            if (Character.isHighSurrogate(c)
                    && (i + 1 == value.length() || !Character.isLowSurrogate(value.charAt(++i)))) {
                throw new IllegalArgumentException("Invalid operation Unicode");
            }
        }
    }

    public boolean matches(String physicalName) {
        boolean contains =
                physicalName != null && !physicalName.isEmpty() && values.contains(physicalName);
        return "include".equals(match) ? contains : !contains;
    }
}
