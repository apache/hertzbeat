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

package org.apache.hertzbeat.observability.metrics.rank;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.query.MetricOutliers;
import org.apache.hertzbeat.common.observability.query.MetricSeriesRank;
import org.apache.hertzbeat.common.observability.query.MetricWindowSelection;

/** Selects original frames only after proving that the scoped scalar population fits the read budget. */
public final class MetricRankPopulation {
    public static final int MAX_GROUPS = MetricWindowSelection.MAX_GROUPS;
    public static final int MAX_POINTS = 38_400;

    private MetricRankPopulation() {
    }

    /** Exclusive per-tick sentinel. Greptime 1.3.1 ignores the Prometheus HTTP range limit. */
    public static int sentinel(long start, long end, long stepMillis) {
        long ticks = 1 + (end / 1000 - start / 1000) / (stepMillis / 1000);
        return (int) Math.min(MAX_GROUPS + 1, MAX_POINTS / ticks);
    }

    /** Keep the original rank entry point for existing compiled readers. */
    public static DatasourceQueryData select(DatasourceQueryData read, MetricSeriesRank rank, long stepMillis, int sentinel) {
        return select(read, (MetricWindowSelection) rank, stepMillis, sentinel);
    }

    /** For PromQL, a saturated tick invalidates the population. SQL supplies its own sentinel before framing. */
    public static DatasourceQueryData select(DatasourceQueryData read, MetricWindowSelection selection, long stepMillis, int sentinel) {
        var groups = MetricPopulationSamples.read(read, sentinel);
        var frames = switch (selection) {
            case MetricOutliers outliers -> MetricPeerOutliers.select(groups, outliers);
            case MetricSeriesRank rank -> ranked(groups, rank, stepMillis);
        };
        return new DatasourceQueryData(read.getRefId(), 200, null, frames);
    }

    private static List<SchemaData> ranked(List<MetricPopulationSamples> groups, MetricSeriesRank rank, long stepMillis) {
        var scores = new ArrayList<Scored>();
        for (var group : groups) {
            scores.add(score(group, rank.statistic(), stepMillis));
        }
        Comparator<Scored> byScore = Scored::compareScore;
        scores.sort((rank.ascending() ? byScore : byScore.reversed()).thenComparing(Scored::compareLabels));
        return scores.stream().limit(rank.limit()).map(Scored::frame).toList();
    }

    private static Scored score(MetricPopulationSamples group, String statistic, long stepMillis) {
        var frame = group.frame();
        var gaps = new TreeSet<Long>();
        var meta = frame.getSchema().getMeta();
        if (meta != null && meta.containsKey("rollupGapStarts")) {
            for (String tick : meta.get("rollupGapStarts").split(",")) { gaps.add(Long.parseLong(tick)); }
        }
        long previousTick = -1;
        BigDecimal previous = null;
        BigDecimal total = BigDecimal.ZERO;
        int count = 0;
        for (var sample : group.samples().entrySet()) {
            long tick = sample.getKey();
            var value = sample.getValue();
            if (value == null) {
                previous = null;
            } else {
                boolean connected = previous != null && (stepMillis == 0 || tick - previousTick == stepMillis)
                        && gaps.subSet(previousTick, false, tick, false).isEmpty();
                total = switch (statistic) {
                    case "max" -> count == 0 ? value : total.max(value);
                    case "min" -> count == 0 ? value : total.min(value);
                    case "last" -> value;
                    case "sum", "mean" -> total.add(value);
                    case "l2norm" -> total.add(value.multiply(value));
                    // The positive factor 1/2000 is common to every signed trapezoid score.
                    case "area" -> connected ? total.add(previous.add(value).multiply(BigDecimal.valueOf(tick - previousTick))) : total;
                    default -> throw new IllegalArgumentException("Invalid series rank statistic");
                };
                count++;
                previous = value;
            }
            previousTick = tick;
        }
        return new Scored(frame, total, BigDecimal.valueOf(statistic.equals("mean") ? count : 1),
                List.copyOf(new TreeMap<>(frame.getSchema().getLabels()).entrySet()));
    }

    private record Scored(SchemaData frame, BigDecimal total, BigDecimal denominator, List<Map.Entry<String, String>> labels) {
        int compareScore(Scored other) {
            return total.multiply(other.denominator).compareTo(other.total.multiply(denominator));
        }

        int compareLabels(Scored other) {
            for (int i = 0; i < Math.min(labels.size(), other.labels.size()); i++) {
                var a = labels.get(i);
                var b = other.labels.get(i);
                int order = a.getKey().compareTo(b.getKey());
                if (order == 0) { order = a.getValue().compareTo(b.getValue()); }
                if (order != 0) { return order; }
            }
            return Integer.compare(labels.size(), other.labels.size());
        }
    }

}
