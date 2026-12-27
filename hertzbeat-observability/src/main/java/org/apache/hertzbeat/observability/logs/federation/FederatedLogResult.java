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

package org.apache.hertzbeat.observability.logs.federation;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Only equal complete source records in the same producer identity domain are merged. */
public record FederatedLogResult(int deliveries, int conflictingIdentities, List<Row> records) {
    record Event(String uid, String timeNs, String service, String status, String raw) { }

    /** One observed event variant with per-source delivery counts. */
    public record Row(String domain, String uid, String timeNs, String service, String status, String raw,
                      Map<String, Integer> sources, boolean conflict) { }

    private record Identity(String domain, String uid) { }

    static final class Builder {
        private final Map<Identity, Map<Event, Map<String, Integer>>> groups = new HashMap<>();
        private int deliveries;

        void add(FederatedLogSources.Source source, Event event) {
            var variants = groups.computeIfAbsent(new Identity(source.domain(), event.uid()), ignored -> new HashMap<>());
            variants.computeIfAbsent(event, ignored -> new TreeMap<>()).merge(source.id(), 1, Integer::sum);
            deliveries++;
        }

        FederatedLogResult finish() {
            var rows = new ArrayList<Row>();
            int conflicts = 0;
            for (var group : groups.entrySet()) {
                boolean conflict = group.getValue().size() > 1;
                if (conflict) {
                    conflicts++;
                }
                group.getValue().forEach((event, counts) -> rows.add(new Row(group.getKey().domain(), event.uid(),
                        event.timeNs(), event.service(), event.status(), event.raw(), Map.copyOf(counts), conflict)));
            }
            rows.sort(Comparator.<Row>comparingLong(row -> Long.parseLong(row.timeNs())).reversed()
                    .thenComparing(Row::domain).thenComparing(Row::uid).thenComparing(Row::raw)
                    .thenComparing(Row::service).thenComparing(Row::status));
            return new FederatedLogResult(deliveries, conflicts, List.copyOf(rows));
        }
    }
}
