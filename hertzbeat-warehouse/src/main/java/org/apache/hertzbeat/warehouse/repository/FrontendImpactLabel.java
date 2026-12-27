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

package org.apache.hertzbeat.warehouse.repository;

import static org.apache.hertzbeat.warehouse.repository.GreptimePeerCalls.literal;

import java.util.regex.Pattern;

/** Identical Java filter and native output constraints keep every public facet selectable. */
enum FrontendImpactLabel {
    NAME("[\\p{L}\\p{M}\\p{N}\\p{P}\\p{S}]", "://|^//"),
    ROUTE("/", "//|[?#\\\\]");

    private static final int MAX_CODE_POINTS = 128;
    private final Pattern printable;
    private final Pattern forbidden;

    FrontendImpactLabel(String first, String forbidden) {
        printable = Pattern.compile("^" + first + "([\\p{L}\\p{M}\\p{N}\\p{P}\\p{S}\\p{Zs}]*[\\p{L}\\p{M}\\p{N}\\p{P}\\p{S}])?\\z");
        this.forbidden = Pattern.compile(forbidden);
    }

    String filter(String value) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        if (value.codePointCount(0, value.length()) > MAX_CODE_POINTS || !printable.matcher(value).matches() || forbidden.matcher(value).find()) {
            throw new IllegalArgumentException("Invalid frontend activity label");
        }
        return value;
    }

    String predicate(String field) {
        return "length(" + field + ")<=" + MAX_CODE_POINTS + " AND regexp_like(" + field + "," + literal(printable.pattern()) + ")"
                + " AND NOT regexp_like(" + field + "," + literal(forbidden.pattern()) + ")";
    }
}
