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

package org.apache.hertzbeat.observability.logs.archive;

import java.util.HashSet;
import java.util.List;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.observability.logs.query.LogSearchEvaluator;
import org.apache.hertzbeat.observability.logs.query.LogSearchParser;

/** Rules are evaluated in document order. An explicit star matches every record. */
public record LogArchiveRule(String name, String query) {
    private static final Pattern NAME = Pattern.compile("[a-z0-9][a-z0-9_-]{0,47}");

    record Compiled(String name, Predicate<LogEntry> matches) { }

    static List<Compiled> compile(List<LogArchiveRule> rules) {
        if (rules == null || rules.size() > 32) {
            throw new IllegalArgumentException("Expected at most 32 archive rules");
        }
        var names = new HashSet<String>();
        return rules.stream().map(rule -> {
            if (rule == null || rule.name == null || !NAME.matcher(rule.name).matches() || !names.add(rule.name)
                    || rule.query == null || rule.query.isBlank() || rule.query.length() > 1024) {
                throw new IllegalArgumentException("Invalid archive name or inclusion query");
            }
            Predicate<LogEntry> matches = rule.query.trim().equals("*") ? entry -> true
                    : LogSearchEvaluator.compile(LogSearchParser.parse(rule.query));
            return new Compiled(rule.name, matches);
        }).toList();
    }
}
