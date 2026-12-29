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

package org.apache.hertzbeat.observability.metrics.rollup;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;

/** Civil-time bucket starts resolved against the IANA zone rules for each individual date. */
public record MetricCalendarWindow(String unit, String alignment, String timeZone) {
    public MetricCalendarWindow {
        if (!ZoneId.getAvailableZoneIds().contains(timeZone)) { throw new ObservabilityQueryRequestException(); }
        switch (unit) {
            case "day" -> {
                if (!alignment.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]")) { throw new ObservabilityQueryRequestException(); }
            }
            case "week" -> DayOfWeek.valueOf(alignment.toUpperCase(Locale.ROOT));
            case "month" -> {
                if (!alignment.matches("[1-9]|[12][0-9]|3[01]")) { throw new ObservabilityQueryRequestException(); }
            }
            default -> throw new ObservabilityQueryRequestException();
        }
    }

    /** Includes the bucket containing start and one exclusive boundary following end. */
    public List<Long> boundaries(long start, long end) {
        if (start <= 0 || end <= start || end - start > MetricRollupPlan.CALENDAR_RANGE_MS) {
            throw new ObservabilityQueryRequestException();
        }
        ZoneId zone = ZoneId.of(timeZone);
        LocalDate date = Instant.ofEpochMilli(start).atZone(zone).toLocalDate();
        LocalTime time = LocalTime.MIDNIGHT;
        switch (unit) {
            case "day" -> time = LocalTime.parse(alignment);
            case "week" -> date = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.valueOf(alignment.toUpperCase(Locale.ROOT))));
            case "month" -> date = monthStart(YearMonth.from(date));
            default -> throw new ObservabilityQueryRequestException();
        }
        while (date.atTime(time).atZone(zone).toInstant().toEpochMilli() > start) {
            date = advance(date, -1);
        }
        List<Long> edges = new ArrayList<>();
        long epoch;
        do {
            epoch = date.atTime(time).atZone(zone).toInstant().toEpochMilli();
            // A skipped civil date may resolve to the same instant as the following date.
            if (edges.isEmpty() || epoch > edges.getLast()) { edges.add(epoch); }
            date = advance(date, 1);
        } while (epoch <= end);
        return edges;
    }

    private LocalDate advance(LocalDate date, int amount) {
        return switch (unit) {
            case "day" -> date.plusDays(amount);
            case "week" -> date.plusWeeks(amount);
            default -> monthStart(YearMonth.from(date).plusMonths(amount));
        };
    }

    private LocalDate monthStart(YearMonth month) {
        return month.atDay(Math.min(Integer.parseInt(alignment), month.lengthOfMonth()));
    }
}
