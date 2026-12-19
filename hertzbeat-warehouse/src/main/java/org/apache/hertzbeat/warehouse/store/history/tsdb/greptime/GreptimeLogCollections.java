/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *   https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import static org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeStructuredLogPredicate.literal;

import java.util.List;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression;
import org.apache.hertzbeat.common.observability.dto.log.LogSearchExpression.Field;
import org.apache.hertzbeat.common.util.JsonUtil;

/** JSONPath predicates on immediate array members and their explicitly selected child fields. */
final class GreptimeLogCollections {
    private GreptimeLogCollections() { }

    static String compile(LogSearchExpression.NumericCollection collection) {
        String condition = numericComparison("@", collection.lower(), collection.upper());
        return members(collection.field(), collection.children(), condition, false);
    }

    static String compile(LogSearchExpression.TextCollection collection) {
        return members(collection.field(), collection.children(), textComparison("@", collection.value()), false);
    }

    static String compile(LogSearchExpression.Nested nested) {
        String conditions = nested.children().stream().map(GreptimeLogCollections::child).collect(Collectors.joining(" && "));
        return members(nested.field(), List.of(), conditions, true);
    }

    private static String members(Field field, List<String> children, String condition, boolean requireParentArray) {
        String column = field.domain() == LogSearchExpression.Domain.RESOURCE ? "resource_attributes" : "log_attributes";
        String root = "$[\"" + field.key() + "\"]";
        String required = requireParentArray ? root + "[0]" : root;
        // JSONPath implicitly unwraps one array in a scalar comparison. Box each array once, then unwrap
        // exactly two levels per explicit step. A nested array is still a container at the comparison.
        String boxed = "parse_json(replace(replace(json_to_string(" + column + "), '[', '[['), ']', ']]'))";
        var path = new StringBuilder(root).append("[*][*]");
        for (String key : children) {
            path.append("[\"").append(key).append("\"][*][*]");
        }
        path.append(" ? (").append(condition).append(')');
        return "COALESCE(CASE WHEN json_path_exists(" + column + ", " + literal(required) + ") THEN json_path_exists("
                + boxed + ", " + literal(path.toString()) + ") END, false)";
    }

    private static String numericComparison(String path, long lower, long upper) {
        return lower == upper ? path + " == " + lower : path + " >= " + lower + " && " + path + " <= " + upper;
    }

    private static String textComparison(String path, String value) {
        // JSONPath rejects the empty literal. Only strings start with themselves and only empty text sorts below NUL.
        if (value.isEmpty()) {
            return path + " starts with " + path + " && " + path + " < \"\\u0000\"";
        }
        // Boxing also doubles brackets in serialized strings. Encode the operand the same way.
        return path + " == " + JsonUtil.toJson(value.replace("[", "[[").replace("]", "]]"));
    }

    private static String child(LogSearchExpression.NestedChild child) {
        String path = "@[\"" + child.key() + "\"]";
        return switch (child) {
            case LogSearchExpression.NestedText text -> textComparison(path, text.value());
            case LogSearchExpression.NestedNumber number -> numericComparison(path, number.lower(), number.upper());
            case LogSearchExpression.NestedBoolean bool -> path + " == " + bool.value();
            case LogSearchExpression.NestedNull ignored -> path + " == null";
        };
    }
}
