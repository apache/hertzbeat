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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import org.apache.hertzbeat.common.observability.dto.log.LogAnalysis;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.common.observability.dto.log.LogSort;

/** Native ordering precedes pagination; timestamp and persisted UID retain their original values. */
final class GreptimeLogSort {
    private GreptimeLogSort() { }

    static String suffix(LogSort sort, int offset, int limit) {
        if (sort == null || offset < 0 || limit < 1 || limit > 1000) {
            throw new IllegalArgumentException("Invalid sorted log page");
        }
        String direction = "asc".equals(sort.direction()) ? " ASC NULLS LAST" : " DESC NULLS LAST";
        // A binary64 value can tie distinct int64s beyond 2^53. For that bucket compare the exact integer
        // or the integral value of the binary64 itself, including doubles just outside the int64 range.
        String exact = "number".equals(sort.type())
                ? ", CASE WHEN ABS(raw_sort_value) >= 9007199254740992 THEN COALESCE(raw_sort_integer, "
                    + "TRY_CAST(raw_sort_value AS DECIMAL(20,0))) END" + direction : "";
        return " ORDER BY raw_sort_value" + direction + exact + ", timestamp DESC, log_record_uid DESC"
                + GreptimeNativeLogs.DELIVERY_TIES + " LIMIT " + limit + " OFFSET " + offset;
    }

    static String projection(LogSort sort) {
        var field = LogFacets.Field.parse(sort.field());
        String value = GreptimeLogFacets.expression(field);
        if ("number".equals(sort.type())) {
            String integer = "CASE WHEN regexp_like(" + value + ", '^-?[0-9]+$') THEN TRY_CAST(" + value
                    + " AS DECIMAL(20,0)) END AS raw_sort_integer";
            return integer + ", " + GreptimeLogMeasurement.sample(new LogAnalysis.Measure("min", sort.field())) + " AS raw_sort_value";
        }
        if (!"builtin".equals(field.source())) {
            String column = "resource".equals(field.source()) ? "resource_attributes" : "log_attributes";
            value = "CASE WHEN " + GreptimeStructuredLogPredicate.stringAt(column, field.key()) + " THEN " + value + " END";
        }
        // ORDER BY resolves the display JSON aliases as text. Evaluate against raw columns in SELECT instead.
        return value + " AS raw_sort_value";
    }
}
