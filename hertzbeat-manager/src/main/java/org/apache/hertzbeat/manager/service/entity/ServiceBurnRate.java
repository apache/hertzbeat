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

import org.apache.hertzbeat.manager.service.entity.ServiceMapContextService.Evidence;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;

/** Calculates dual-window consumption of the same objective's error budget. */
public final class ServiceBurnRate {
    private static final int BASIS_POINTS = 10_000;
    private static final int MAX_LONG_MINUTES = 48 * 60;

    private ServiceBurnRate() {
    }

    /** The target comes from the service's saved rolling objectives. */
    public record Configuration(boolean enabled, int targetDays, int longMinutes, int shortMinutes, double threshold) {
        boolean validFor(Integer targetBasisPoints) {
            return targetBasisPoints != null && targetBasisPoints > 0 && targetBasisPoints < BASIS_POINTS
                    && validWindows() && threshold <= multiplier(targetBasisPoints);
        }

        boolean validWindows() {
            return longMinutes >= 60 && longMinutes <= MAX_LONG_MINUTES && shortMinutes >= 1 && shortMinutes < longMinutes
                    && Double.isFinite(threshold) && threshold > 0;
        }

        Configuration disabled() {
            return new Configuration(false, targetDays, longMinutes, shortMinutes, threshold);
        }
    }

    /** Stores the authenticated scope alongside the settings used by background evaluation. */
    record Binding(String workspace, String environment, String namespace, String serviceName, Configuration configuration) {
        Binding(Scope scope, Configuration configuration) {
            this(scope.workspace(), scope.environment(), scope.exactNamespace(), scope.exactName(), configuration);
        }

        Scope scope(long end) {
            return new Scope(workspace, Math.max(0, end - 1), end, null, environment, serviceName, namespace);
        }

        String serviceKey() {
            return new ObservedService(workspace, environment, namespace, serviceName).nodeId();
        }
    }

    /** Output of a scheduled check with its stored source of authority. */
    record Check(Binding binding, Evaluation evaluation) {
    }

    /** Unknown time makes the calculated burn rate an interval instead of a point. */
    public record Rate(double minimum, double maximum) {
    }

    /** State changes require actual evidence. */
    public enum State {
        DISABLED, OK, FIRING, NO_DATA, UNAVAILABLE
    }

    /** Historical or scheduled evaluation through an exact instant. */
    public record Evaluation(long end, State state, Rate longRate, Rate shortRate) {
        static Evaluation empty(long end, State state) {
            return new Evaluation(end, state, null, null);
        }
    }

    private record Observation(Rate rate, State missing) {
        static Observation available(double minimum, double maximum) {
            return new Observation(new Rate(minimum, maximum), null);
        }
    }

    static Evaluation evaluate(Configuration configuration, int target, long end, Evidence longWindow, Evidence shortWindow) {
        double factor = multiplier(target);
        var longer = observation(longWindow, factor);
        var shorter = observation(shortWindow, factor);
        return new Evaluation(end, state(configuration.threshold(), longer, shorter), longer.rate(), shorter.rate());
    }

    private static State state(double threshold, Observation longer, Observation shorter) {
        if (longer.missing() == State.UNAVAILABLE || shorter.missing() == State.UNAVAILABLE) {
            return State.UNAVAILABLE;
        }
        if (longer.rate() == null || shorter.rate() == null) {
            return State.NO_DATA;
        }
        if (longer.rate().maximum() < threshold || shorter.rate().maximum() < threshold) {
            return State.OK;
        }
        return longer.rate().minimum() >= threshold && shorter.rate().minimum() >= threshold ? State.FIRING : State.NO_DATA;
    }

    private static Observation observation(Evidence evidence, double factor) {
        if (evidence == null) {
            return new Observation(null, State.UNAVAILABLE);
        }
        if (evidence.objectiveRequests() != null) {
            var requests = evidence.objectiveRequests();
            return events(requests.total(), requests.errors(), factor);
        }
        if (evidence.objectiveMetrics() != null) {
            var metrics = evidence.objectiveMetrics();
            return switch (metrics.status()) {
                case MEASURED -> events(metrics.good() + metrics.bad(), metrics.bad(), factor);
                case NO_SAMPLES -> new Observation(null, State.NO_DATA);
                case UNAVAILABLE -> new Observation(null, State.UNAVAILABLE);
            };
        }
        var uptime = evidence.objectiveUptime();
        if (uptime == null) {
            return new Observation(null, State.UNAVAILABLE);
        }
        return switch (uptime.status()) {
            case MEASURED -> {
                long total = uptime.end() - uptime.start();
                yield Observation.available(uptime.downMillis() * factor / total,
                        (uptime.downMillis() + uptime.unknownMillis()) * factor / total);
            }
            case NO_SAMPLES -> new Observation(null, State.NO_DATA);
            case UNAVAILABLE -> new Observation(null, State.UNAVAILABLE);
        };
    }

    private static Observation events(double total, double failures, double factor) {
        if (total == 0) {
            return new Observation(null, State.NO_DATA);
        }
        double rate = failures / total * factor;
        return Observation.available(rate, rate);
    }

    private static double multiplier(int target) {
        return (double) BASIS_POINTS / (BASIS_POINTS - target);
    }
}
