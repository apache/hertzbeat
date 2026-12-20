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

package org.apache.hertzbeat.common.observability.dto.log;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Verifies full-population prefix counts and per-parent rank budgets. */
final class LogAnalysisHierarchy {
    private LogAnalysisHierarchy() { }

    static int maxGroups(LogAnalysis.Grouping grouping) {
        int bound = 0;
        int parents = 1;
        for (var dimension : grouping.dimensions()) {
            parents *= dimension.limit();
            bound += parents;
        }
        return bound;
    }

    static void validate(List<LogAnalysis.Group> groups, LogAnalysis.Grouping grouping, long total) {
        Map<List<LogAnalysis.GroupKey>, Long> counts = new HashMap<>();
        Map<List<LogAnalysis.GroupKey>, Integer> children = new HashMap<>();
        Map<List<LogAnalysis.GroupKey>, Long> covered = new HashMap<>();
        counts.put(List.of(), total);
        for (var group : groups) {
            var keys = group.keys();
            if (keys == null || keys.size() > grouping.dimensions().size()) {
                throw new IllegalArgumentException("Invalid analysis prefix");
            }
            for (int i = 0; i < keys.size(); i++) {
                var key = keys.get(i);
                if (!key.field().equals(grouping.dimensions().get(i).field()) || !"value".equals(key.kind()) || key.value().isEmpty()) {
                    throw new IllegalArgumentException("Invalid analysis prefix key");
                }
            }
            counts.put(keys, group.count());
            var parent = keys.subList(0, keys.size() - 1);
            if (children.merge(parent, 1, Integer::sum) > grouping.dimensions().get(parent.size()).limit()) {
                throw new IllegalArgumentException("Too many analysis children");
            }
            covered.merge(parent, group.count(), Math::addExact);
        }
        if (covered.entrySet().stream().anyMatch(entry -> entry.getValue() > counts.getOrDefault(entry.getKey(), 0L))) {
            throw new IllegalArgumentException("Missing or inconsistent analysis parent");
        }
    }
}
