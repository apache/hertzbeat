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

package org.apache.hertzbeat.observability.logs.pipeline;

import io.opentelemetry.proto.common.v1.AnyValue;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.function.Function;
import java.util.function.Predicate;
import org.apache.hertzbeat.common.entity.log.LogEntry;

/** The first matching Explorer query supplies the category value. */
public record LogCategory(String name, String query) {
    private record Choice<T>(Predicate<T> matches, AnyValue value) { }

    static Function<LogEntry, AnyValue> compile(List<LogCategory> categories) {
        return compile(categories, LogPipeline::filter);
    }

    static <T> Function<T, AnyValue> compile(List<LogCategory> categories, Function<String, Predicate<T>> filter) {
        if (categories == null || categories.isEmpty() || categories.size() > 100) {
            throw new IllegalArgumentException("Expected 1 to 100 log categories");
        }
        var names = new HashSet<String>();
        var choices = new ArrayList<Choice<T>>();
        for (var category : categories) {
            if (category == null || category.name == null || category.name.isBlank() || category.name.length() > 100
                    || !category.name.equals(category.name.strip()) || !names.add(category.name)) {
                throw new IllegalArgumentException("Invalid log category name");
            }
            choices.add(new Choice<>(filter.apply(category.query), LogAttributeParser.text(category.name)));
        }
        return entry -> {
            for (var choice : choices) {
                if (choice.matches.test(entry)) {
                    return choice.value;
                }
            }
            return null;
        };
    }
}
