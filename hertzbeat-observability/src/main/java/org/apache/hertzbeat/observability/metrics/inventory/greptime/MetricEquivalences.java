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

package org.apache.hertzbeat.observability.metrics.inventory.greptime;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/** Documented gauge equivalences, including tag predicates and the scale of each public name. */
public final class MetricEquivalences {
    enum Kind { HOST_LOAD, CPU, GOROUTINES }

    record Member(String name, String state, int unitsPerCanonical, boolean otel) {
        String table() {
            return name.replace('.', '_');
        }

        String unitTable() {
            if ("system.cpu.utilization".equals(name)) { return table() + "_ratio"; }
            return state == null ? table() : table() + "_percent";
        }

        List<String> tables() {
            String withUnit = unitTable();
            return withUnit.equals(table()) ? List.of(withUnit) : List.of(withUnit, table());
        }
    }

    record Selection(Kind kind, Member requested, List<Member> members) {
        String unit() {
            return switch (kind) {
                case CPU -> requested.otel() ? "1" : "%";
                case GOROUTINES -> "{goroutine}";
                case HOST_LOAD -> null;
            };
        }
    }

    private record Family(Kind kind, List<Member> members) { }

    private static final List<Family> FAMILIES = families();

    private MetricEquivalences() { }

    private static List<Family> families() {
        var families = new ArrayList<Family>();
        for (int minutes : List.of(1, 5, 15)) {
            families.add(pair(Kind.HOST_LOAD, "system.cpu.load_average." + minutes + "m", "system.load." + minutes));
        }
        families.add(pair(Kind.GOROUTINES, "go.goroutine.count", "runtime.go.metrics.sched_goroutines.goroutines"));
        var cpu = new ArrayList<Member>();
        cpu.add(new Member("system.cpu.utilization", null, 1, true));
        Map.of("idle", "idle", "iowait", "wait", "stolen", "steal", "system", "system", "user", "user")
                .entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(entry ->
                        cpu.add(new Member("system.cpu." + entry.getKey(), entry.getValue(), 100, false)));
        families.add(new Family(Kind.CPU, List.copyOf(cpu)));
        return List.copyOf(families);
    }

    private static Family pair(Kind kind, String otel, String agent) {
        return new Family(kind, List.of(new Member(otel, null, 1, true), new Member(agent, null, 1, false)));
    }

    static Selection resolve(String name) {
        for (var family : FAMILIES) {
            for (var member : family.members()) {
                if (member.name().equals(name) || member.tables().contains(name)) {
                    List<Member> members = member.state() == null ? family.members()
                            : family.members().stream().filter(other -> other.otel() || member.equals(other)).toList();
                    return new Selection(family.kind(), member, members);
                }
            }
        }
        return null;
    }

    /** The names to which this query can map, in canonical-source order. */
    public static List<String> names(String metric) {
        var selection = resolve(metric);
        return selection == null ? List.of() : selection.members().stream().map(Member::name).toList();
    }

    /** Physical query attempts, including empty reads, for the workspace usage history. */
    public static Set<String> tables(String metric) {
        var selection = resolve(metric);
        return selection == null ? Set.of(metric) : selection.members().stream().flatMap(member -> member.tables().stream()).collect(Collectors.toSet());
    }

    /** Catalog and query APIs accept both the documented metric name and its storage spelling. */
    public static String physicalName(String name, boolean combined) {
        if (name == null || !name.contains(".")) { return name; }
        var selection = resolve(name);
        if (selection == null) { return name; }
        return combined ? selection.requested().table() : selection.requested().unitTable();
    }
}
