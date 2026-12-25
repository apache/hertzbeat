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

package org.apache.hertzbeat.manager.service.impl;

import static org.apache.hertzbeat.manager.service.impl.WorkspaceIncidentService.require;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.zone.ZoneOffsetTransition;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;
import java.util.function.UnaryOperator;
import org.apache.hertzbeat.common.observability.query.MetricCalendarZone;

/** Projects the fixed chart window across the zone's actual local-calendar boundaries for source verification. */
record IncidentCalendarWindow(long from, long to, long seconds) {

    IncidentCalendarWindow shift(long delta) {
        long offset = Math.multiplyExact(delta, 1000);
        require(delta >= 0);
        return new IncidentCalendarWindow(from - offset, to - offset, Math.addExact(seconds, delta));
    }

    List<IncidentCalendarWindow> calendar(String interval, String quotedZone) {
        try {
            String value = unquote(interval);
            var zone = MetricCalendarZone.resolve(unquote(quotedZone));
            String unit = value.endsWith("mo") ? "mo" : value.substring(value.length() - 1);
            long amount = Long.parseLong(value.substring(1, value.length() - unit.length()));
            UnaryOperator<LocalDate> earlier = switch (unit) {
                case "mo" -> date -> date.minusMonths(amount);
                case "w" -> date -> date.minusWeeks(amount);
                default -> date -> date.minusDays(amount);
            };
            var cuts = new TreeSet<Long>();
            cuts.add(from);
            cuts.add(to + 1);
            transitions(zone, from, to).forEach(change -> cuts.add(change.getInstant().toEpochMilli()));
            var first = Instant.ofEpochMilli(from).atOffset(ZoneOffset.UTC).toLocalDate().minusDays(1);
            var last = Instant.ofEpochMilli(to).atOffset(ZoneOffset.UTC).toLocalDate().plusDays(1);
            for (var day = first; !day.isAfter(last); day = day.plusDays(1)) {
                addDayCuts(zone, day, earlier.apply(day), cuts);
            }
            return segments(zone, earlier, cuts);
        } catch (DateTimeException | ArithmeticException invalid) {
            return List.of();
        }
    }

    private static String unquote(String argument) {
        return argument.substring(argument.indexOf('"') + 1, argument.lastIndexOf('"'));
    }

    private void addDayCuts(ZoneId zone, LocalDate day, LocalDate historical, TreeSet<Long> cuts) {
        var midnight = day.atStartOfDay();
        zone.getRules().getValidOffsets(midnight).forEach(offset -> addCut(midnight.toInstant(offset).toEpochMilli(), cuts));
        long start = historical.atStartOfDay(zone).toInstant().toEpochMilli();
        long end = historical.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();
        for (var change : transitions(zone, start - 86400000L, end + 86400000L)) {
            addWallCut(day, historical, change.getDateTimeBefore(), zone, cuts);
            addWallCut(day, historical, change.getDateTimeAfter(), zone, cuts);
        }
        addWallCut(day, historical, Instant.EPOCH.atZone(zone).toLocalDateTime(), zone, cuts);
    }

    private void addWallCut(LocalDate day, LocalDate historical, LocalDateTime wall, ZoneId zone, TreeSet<Long> cuts) {
        if (wall.toLocalDate().equals(historical)) {
            var display = day.atTime(wall.toLocalTime());
            zone.getRules().getValidOffsets(display).forEach(offset -> addCut(display.toInstant(offset).toEpochMilli(), cuts));
        }
    }

    private void addCut(long time, TreeSet<Long> cuts) {
        if (from < time && time <= to) {
            cuts.add(time);
        }
    }

    private static List<ZoneOffsetTransition> transitions(ZoneId zone, long start, long end) {
        var result = new ArrayList<ZoneOffsetTransition>();
        var rules = zone.getRules();
        var next = rules.nextTransition(Instant.ofEpochMilli(start).minusNanos(1));
        while (next != null && !next.getInstant().isAfter(Instant.ofEpochMilli(end))) {
            result.add(next);
            next = rules.nextTransition(next.getInstant());
        }
        return result;
    }

    private List<IncidentCalendarWindow> segments(ZoneId zone, UnaryOperator<LocalDate> earlier, TreeSet<Long> cuts) {
        var result = new ArrayList<IncidentCalendarWindow>();
        for (long start : cuts.headSet(to + 1)) {
            var wall = Instant.ofEpochMilli(start).atZone(zone);
            var prior = earlier.apply(wall.toLocalDate()).atTime(wall.toLocalTime());
            List<ZoneOffset> options = zone.getRules().getValidOffsets(prior);
            if (options.isEmpty()) {
                continue;
            }
            long previous = prior.toInstant(options.contains(wall.getOffset()) ? wall.getOffset() : options.getFirst()).toEpochMilli();
            if (previous < 0) {
                continue;
            }
            long delta = start - previous;
            long offset = seconds + delta / 1000L;
            var interval = new IncidentCalendarWindow(previous, cuts.higher(start) - 1 - delta, offset);
            if (!result.isEmpty() && result.getLast().to() + 1 == previous && result.getLast().seconds() == offset) {
                interval = new IncidentCalendarWindow(result.removeLast().from(), interval.to(), offset);
            }
            result.add(interval);
        }
        return result;
    }
}
