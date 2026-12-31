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
import java.util.Arrays;
import java.util.BitSet;
import java.util.List;
import java.util.Objects;
import java.util.TreeSet;
import java.util.stream.IntStream;
import org.apache.hertzbeat.common.entity.dto.query.DatasourceQueryData.SchemaData;
import org.apache.hertzbeat.common.observability.query.MetricOutliers;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/** Compare the complete selected population and return original frames for its outlying peers. */
final class MetricPeerOutliers {
    private static final BigDecimal NORMAL_SCALE = new BigDecimal("1.4826");
    private static final BigDecimal RELATIVE_FLOOR = new BigDecimal("0.01");
    private static final BigDecimal TWO = BigDecimal.valueOf(2);
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    private MetricPeerOutliers() {
    }

    static List<SchemaData> select(List<MetricPopulationSamples> groups, MetricOutliers request) {
        if (groups.isEmpty()) { return List.of(); }
        if (groups.size() < 2) { throw new TelemetryStorageUnavailableException(); }
        var tolerance = BigDecimal.valueOf(request.tolerance());
        boolean scaled = request.algorithm().startsWith("scaled");
        return request.percentage() != null
                ? mad(groups, tolerance, BigDecimal.valueOf(request.percentage()), scaled)
                : clusters(groups, tolerance, scaled);
    }

    private static List<SchemaData> mad(List<MetricPopulationSamples> groups, BigDecimal tolerance, BigDecimal percentage, boolean scaled) {
        var all = groups.stream().flatMap(group -> group.samples().values().stream()).filter(Objects::nonNull).toArray(BigDecimal[]::new);
        var center = median(all);
        var deviations = Arrays.stream(all).map(value -> value.subtract(center).abs()).toArray(BigDecimal[]::new);
        var width = median(deviations).multiply(NORMAL_SCALE);
        if (scaled) {
            var magnitudes = Arrays.stream(all).map(BigDecimal::abs).toArray(BigDecimal[]::new);
            width = width.max(median(magnitudes).multiply(RELATIVE_FLOOR));
        }
        var band = width.multiply(tolerance);
        var selected = new ArrayList<SchemaData>();
        for (var group : groups) {
            int observed = 0;
            int outside = 0;
            for (var value : group.samples().values()) {
                if (value != null) {
                    observed++;
                    if (value.subtract(center).abs().compareTo(band) > 0) { outside++; }
                }
            }
            if (HUNDRED.multiply(BigDecimal.valueOf(outside)).compareTo(percentage.multiply(BigDecimal.valueOf(observed))) > 0) {
                selected.add(group.frame());
            }
        }
        return selected;
    }

    private static List<SchemaData> clusters(List<MetricPopulationSamples> groups, BigDecimal tolerance, boolean scaled) {
        var shared = new TreeSet<>(groups.getFirst().samples().keySet());
        for (var group : groups) {
            shared.removeIf(tick -> group.samples().get(tick) == null);
        }
        if (shared.isEmpty()) { throw new TelemetryStorageUnavailableException(); }
        var peers = groups.stream().map(group -> shared.stream().map(group.samples()::get).toArray(BigDecimal[]::new)).toList();
        var center = new BigDecimal[shared.size()];
        for (int i = 0; i < center.length; i++) {
            int column = i;
            center[i] = median(peers.stream().map(peer -> peer[column]).toArray(BigDecimal[]::new));
        }
        var distances = peers.stream().map(peer -> squaredDistance(peer, center, null)).sorted().toList();
        var floor = scaled ? Arrays.stream(center).map(x -> x.multiply(x)).reduce(BigDecimal.ZERO, BigDecimal::add)
                .multiply(RELATIVE_FLOOR.multiply(tolerance).pow(2)) : BigDecimal.ZERO;
        var radius = Radius.of(distances, NORMAL_SCALE.multiply(tolerance), floor);
        var largest = largestComponent(peers, radius);
        return IntStream.range(0, groups.size()).filter(i -> !largest.get(i)).mapToObj(i -> groups.get(i).frame()).toList();
    }

    private static BitSet largestComponent(List<BigDecimal[]> peers, Radius radius) {
        var remaining = new BitSet(peers.size());
        remaining.set(0, peers.size());
        var largest = new BitSet(peers.size());
        boolean tied = false;
        while (!remaining.isEmpty()) {
            int first = remaining.nextSetBit(0);
            remaining.clear(first);
            var component = new ArrayList<Integer>();
            component.add(first);
            for (int index = 0; index < component.size(); index++) {
                var from = peers.get(component.get(index));
                for (int next = remaining.nextSetBit(0); next >= 0; next = remaining.nextSetBit(next + 1)) {
                    if (radius.contains(squaredDistance(from, peers.get(next), radius.upperBound()))) {
                        remaining.clear(next);
                        component.add(next);
                    }
                }
            }
            if (component.size() > largest.cardinality()) {
                largest.clear();
                component.forEach(largest::set);
                tied = false;
            } else if (component.size() == largest.cardinality()) {
                tied = true;
            }
        }
        if (tied) { throw new TelemetryStorageUnavailableException(); }
        return largest;
    }

    private static BigDecimal squaredDistance(BigDecimal[] a, BigDecimal[] b, BigDecimal ceiling) {
        var sum = BigDecimal.ZERO;
        for (int i = 0; i < a.length; i++) {
            var delta = a[i].subtract(b[i]);
            sum = sum.add(delta.multiply(delta));
            if (ceiling != null && sum.compareTo(ceiling) > 0) { break; }
        }
        return sum;
    }

    private static BigDecimal median(BigDecimal[] values) {
        Arrays.sort(values);
        int upper = values.length / 2;
        return values.length % 2 == 1 ? values[upper] : values[upper - 1].add(values[upper]).divide(TWO);
    }

    /** Square the median of the two middle distances without rounding either square root. */
    private record Radius(BigDecimal midpoint, BigDecimal crossSquared, BigDecimal floor, BigDecimal upperBound) {
        static Radius of(List<BigDecimal> squares, BigDecimal factor, BigDecimal floor) {
            var a = squares.get((squares.size() - 1) / 2);
            var b = squares.get(squares.size() / 2);
            var quarter = factor.divide(TWO).pow(2);
            return new Radius(quarter.multiply(a.add(b)), quarter.multiply(TWO).pow(2).multiply(a).multiply(b),
                    floor, b.multiply(factor.pow(2)).max(floor));
        }

        boolean contains(BigDecimal squared) {
            if (squared.compareTo(floor) <= 0 || squared.compareTo(midpoint) <= 0) { return true; }
            return squared.compareTo(upperBound) <= 0 && squared.subtract(midpoint).pow(2).compareTo(crossSquared) <= 0;
        }
    }
}
