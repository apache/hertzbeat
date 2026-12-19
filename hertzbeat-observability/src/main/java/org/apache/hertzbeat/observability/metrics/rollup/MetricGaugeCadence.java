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

import java.util.List;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.observability.metrics.inventory.MetricInventoryRepository.Labels;

/** Declared gauge cadence and its evidence in a bounded physical sample population. */
public final class MetricGaugeCadence {
    private static final Pattern MARKER = Pattern.compile("gauge/([1-9][0-9]{0,4})");

    private MetricGaugeCadence() { }

    static long intervalMillis(String marker) {
        var match = MARKER.matcher(marker == null ? "" : marker);
        if (!match.matches()) { return 0; }
        long seconds = Long.parseLong(match.group(1));
        return seconds <= 86_400 ? seconds * 1000 : 0;
    }

    public static String declaration(Labels catalog) {
        if (!"ready".equals(catalog.state()) || catalog.truncated() || catalog.items().size() != 1) { return null; }
        String marker = catalog.items().getFirst();
        return intervalMillis(marker) > 0 ? marker : null;
    }

    public static boolean confirmed(String declaration, List<SchemaData> frames) {
        long cadence = intervalMillis(declaration);
        if (cadence == 0) { return false; }
        boolean repeated = false;
        for (var frame : frames) {
            long previous = -1;
            for (var point : frame.getData()) {
                if (point[1] == null) { continue; }
                if (!declaration.equals(frame.getSchema().getLabels().get(MetricTypeBuckets.SUBMISSION))) { return false; }
                long tick = ((Number) point[0]).longValue();
                if (previous >= 0) {
                    long gap = tick - previous;
                    if (gap <= 0 || gap % cadence != 0) { return false; }
                    repeated |= gap == cadence;
                }
                previous = tick;
            }
        }
        return repeated;
    }
}
