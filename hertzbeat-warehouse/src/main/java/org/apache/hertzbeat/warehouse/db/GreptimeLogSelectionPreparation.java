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

package org.apache.hertzbeat.warehouse.db;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.observability.dto.log.LogGroupSelection;
import org.apache.hertzbeat.common.observability.dto.log.PreparedLogGroupSelection;

/** Resolve numeric attribute values using the same native JSON projection as the stored logs. */
final class GreptimeLogSelectionPreparation {

    private static final Pattern NUMBER = Pattern.compile("[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?");

    private static final List<String> PROBE = List.of("2", "2.0", "-0.0", "1e-8", "1e20", "1e309", "-1e309");

    private static final List<String> EXPECTED = List.of("2", "2.0", "-0.0", "1e-8", "1e+20", "inf", "-inf");
    private final Function<String, List<Map<String, Object>>> sql;
    private final long deadline;

    GreptimeLogSelectionPreparation(Function<String, List<Map<String, Object>>> sql, long deadline) {
        this.sql = sql;
        this.deadline = deadline;
    }

    PreparedLogGroupSelection prepare(LogGroupSelection selection) {
        checkDeadline();
        var candidates = new ArrayList<Candidate>();
        for (var key : selection.groups()) { candidates.add(candidate(key)); }
        var tokens = new ArrayList<>(PROBE);
        for (var candidate : candidates) {
            tokens.add(candidate.integer() == null ? "null" : candidate.integer().toString());
            tokens.add(candidate.decimal() == null ? "null" : numberToken(candidate.decimal()));
        }
        checkDeadline();
        var rows = sql.apply(projectionSql(tokens));
        checkDeadline();
        if (rows.size() != tokens.size()) { throw malformed(); }
        var projected = new ArrayList<String>();
        for (int i = 0; i < rows.size(); i++) {
            var row = rows.get(i);
            if (!(row.get("id") instanceof Number id) || id.longValue() != i || id.doubleValue() != i) {
                throw malformed();
            }
            Object value = row.get("value");
            if (value != null && !(value instanceof String)) { throw malformed(); }
            projected.add((String) value);
        }
        if (!projected.subList(0, PROBE.size()).equals(EXPECTED)) { throw unsupported(); }
        var targets = new ArrayList<PreparedLogGroupSelection.Target>();
        for (int i = 0; i < candidates.size(); i++) {
            var candidate = candidates.get(i);
            var key = selection.groups().get(i);
            String integer = projected.get(PROBE.size() + i * 2);
            String decimal = projected.get(PROBE.size() + i * 2 + 1);
            targets.add(new PreparedLogGroupSelection.Target(key,
                    candidate.integer() != null && key.value().equals(integer) ? candidate.integer() : null,
                    candidate.decimal() != null && key.value().equals(decimal) ? Double.doubleToRawLongBits(candidate.decimal()) : null));
        }
        return new PreparedLogGroupSelection(selection, targets);
    }

    private void checkDeadline() {
        if (Thread.currentThread().isInterrupted() || System.nanoTime() >= deadline) {
            throw new GreptimeQueryGuard.QueryTimeoutException("Log selection preparation deadline exceeded", null);
        }
    }


    private static Candidate candidate(LogGroupSelection.Key key) {
        Long integer = null;
        Double decimal = null;
        if ("value".equals(key.kind()) && !isService(key)) {
            String value = key.value();
            if (NUMBER.matcher(value).matches()) {
                try { integer = Long.valueOf(value); } catch (NumberFormatException ignored) { /* Not an OTLP Int64. */ }
                try {
                    double parsed = Double.parseDouble(value);
                    if (Double.isFinite(parsed)) { decimal = parsed; }
                } catch (NumberFormatException ignored) { /* String-only candidate. */ }
            } else if ("inf".equals(value) || "-inf".equals(value)) {
                decimal = "inf".equals(value) ? Double.POSITIVE_INFINITY : Double.NEGATIVE_INFINITY;
            }
        }
        return new Candidate(integer, decimal);
    }


    private static boolean isService(LogGroupSelection.Key key) { return "builtin:serviceName".equals(key.field().id()); }

    private static String numberToken(double value) {
        return Double.isInfinite(value) ? (value > 0 ? "1e309" : "-1e309") : Double.toString(value);
    }

    private static String projectionSql(List<String> tokens) {
        var values = new ArrayList<String>();
        for (int i = 0; i < tokens.size(); i++) { values.add("(" + i + ",'" + tokens.get(i) + "')"); }
        return "SELECT id, json_get_string(parse_json(concat('{\"v\":', token, '}')), '$[\"v\"]') AS value FROM (VALUES "
                + String.join(",", values) + ") AS fixture(id, token) ORDER BY id";
    }

    private static IllegalStateException malformed() { return new IllegalStateException("Malformed log projection response"); }

    private static UnsupportedOperationException unsupported() { return new UnsupportedOperationException("Unsupported live log projection"); }

    private record Candidate(Long integer, Double decimal) { }
}
