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

package org.apache.hertzbeat.manager.service.entity;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import tools.jackson.databind.JsonNode;

/** Recorded retained profile values at the end of each populated bucket. */
public record ServiceRetainedProfileSeries(List<Point> points) {
    static final int MAX_POINTS = 120;

    /** Sample weight and inclusive bucket end in epoch milliseconds. */
    public record Point(long timestamp, double value) {
    }

    static List<Point> points(JsonNode response, long anchor, long end) {
        return points(response, anchor, end, MAX_POINTS + 1);
    }

    static Optional<Point> edge(JsonNode response, long providerStart, long providerEnd, long start, long end) {
        return average(points(response, providerStart - 1, providerEnd, 3_002), start, end);
    }

    private static Optional<Point> average(List<Point> points, long start, long end) {
        var value = points.stream().filter(point -> point.timestamp() >= start && point.timestamp() < end)
                .mapToDouble(Point::value).average();
        return value.isPresent() ? Optional.of(new Point(end - 1, value.getAsDouble())) : Optional.empty();
    }

    private static List<Point> points(JsonNode response, long anchor, long end, int maximum) {
        JsonNode series = response.path("series");
        if ((series.isMissingNode() && response.isEmpty()) || (series.isArray() && series.isEmpty())) {
            return List.of();
        }
        if (!series.isArray() || series.size() != 1) {
            throw invalid();
        }
        JsonNode input = series.get(0).path("points");
        if (!input.isArray() || input.size() > maximum) {
            throw invalid();
        }
        var result = new ArrayList<Point>();
        long previous = anchor;
        for (JsonNode entry : input) {
            long timestamp = Long.parseLong(entry.path("timestamp").asString());
            if (timestamp == anchor) {
                continue;
            }
            JsonNode measure = entry.path("value");
            double value = measure.isMissingNode() ? 0 : measure.asDouble(Double.NaN);
            if (timestamp <= previous || timestamp > end || !Double.isFinite(value) || value < 0) {
                throw invalid();
            }
            result.add(new Point(timestamp, value));
            previous = timestamp;
        }
        return result;
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid retained profile series");
    }
}
