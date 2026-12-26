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
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.manager.service.entity.ServiceProfileFlameGraph.Frame;

/** Supported hotspots in native Go CPU and mutex profiles, measured in their original units. */
public final class ServiceProfileInsights {
    private static final int MIN_SAMPLES = 12;
    private static final Set<String> REGEX = Set.of("regexp.Compile", "regexp.compile", "regexp.CompilePOSIX",
            "regexp.MustCompile", "regexp.MustCompilePOSIX", "regexp/syntax.Compile", "regexp/syntax.Parse");
    private static final Set<String> GC = Set.of("runtime.GC", "runtime.gcBgMarkWorker", "runtime.gcDrain",
            "runtime.gcDrainMarkWorkerDedicated", "runtime.gcDrainMarkWorkerIdle", "runtime.gcDrainMarkWorkerFractional",
            "runtime.gcAssistAlloc", "runtime.gcMarkTermination", "runtime.scanobject", "runtime.markroot");
    private static final Set<String> MUTEX = Set.of("sync.(*Mutex).Unlock", "internal/sync.(*Mutex).Unlock",
            "sync.(*RWMutex).Unlock", "sync.(*RWMutex).RUnlock");

    private ServiceProfileInsights() {
    }

    /** Detector output for the selected profile window. */
    public record Result(long start, long end, Coverage coverage, List<Finding> findings) { }

    /** Independent input coverage for CPU and mutex contention. */
    public record Coverage(State cpu, State mutex) { }

    /** PARTIAL denotes stack samples folded by the provider or missing symbols. */
    public enum State { UNCONFIGURED, NO_DATA, UNSUPPORTED, LOW_SUPPORT, PARTIAL, MEASURED }

    /** Observed activity, qualified by native weight and event count. */
    public enum Kind { REGEX_COMPILATION, GARBAGE_COLLECTION, LOCK_CONTENTION }

    /** Inclusive weight for the named frame and the full profile in nanoseconds, with corresponding native counts. */
    public record Measurement(long weightNs, long totalNs, long samples, long totalSamples) { }

    /** The same frame in the preceding equal-length window is attached when sufficiently measured. */
    public record Finding(Kind kind, String profileType, String frame, Measurement current, Measurement baseline) { }

    @FunctionalInterface
    interface ReadGraph {
        ServiceProfileFlameGraph read(long start, long end, String type);
    }

    private enum Family {
        CPU("process_cpu:cpu:nanoseconds:cpu:nanoseconds", "process_cpu:samples:count:cpu:nanoseconds"),
        MUTEX_DELAY("mutex:delay:nanoseconds:contentions:count", "mutex:contentions:count:contentions:count");

        final String weightType;
        final String countType;

        Family(String weightType, String countType) {
            this.weightType = weightType;
            this.countType = countType;
        }

        boolean available(Set<String> ids) {
            return ids.contains(weightType) && ids.contains(countType);
        }

        Kind kind(String name) {
            if (this == MUTEX_DELAY) {
                return MUTEX.contains(name) ? Kind.LOCK_CONTENTION : null;
            }
            if (REGEX.contains(name)) {
                return Kind.REGEX_COMPILATION;
            }
            return GC.contains(name) ? Kind.GARBAGE_COLLECTION : null;
        }
    }

    static Result unconfigured(long start, long end) {
        return new Result(start, end, new Coverage(State.UNCONFIGURED, State.UNCONFIGURED), List.of());
    }

    static Result read(long start, long end, Set<String> ids, ReadGraph reader) {
        var findings = new ArrayList<Finding>();
        State cpu = inspect(Family.CPU, ids, start, end, reader, findings);
        State mutex = inspect(Family.MUTEX_DELAY, ids, start, end, reader, findings);
        return new Result(start, end, new Coverage(cpu, mutex), List.copyOf(findings));
    }

    private static State inspect(Family family, Set<String> ids, long start, long end, ReadGraph reader, List<Finding> findings) {
        if (ids.isEmpty()) {
            return State.NO_DATA;
        }
        if (!family.available(ids)) {
            Family other = family == Family.CPU ? Family.MUTEX_DELAY : Family.CPU;
            String prefix = family == Family.CPU ? "process_cpu:" : "mutex:";
            if (other.available(ids) && ids.stream().noneMatch(id -> id.startsWith(prefix))) {
                return State.NO_DATA;
            }
            return State.UNSUPPORTED;
        }
        var current = observe(family, start, end, reader);
        State state = current.state();
        // Pyroscope 2.5 can return an empty merge for identical inclusive RPC bounds even with a profile at that instant.
        if (state == State.NO_DATA && end - start == 1) {
            return State.UNSUPPORTED;
        }
        if (state != State.MEASURED && state != State.PARTIAL) {
            return state;
        }
        // Pick one attributable symbol per activity. Nested compiler and runtime frames can describe the same samples.
        var best = new EnumMap<Kind, String>(Kind.class);
        current.weights.byName.keySet().stream().sorted(Comparator
                .<String>comparingLong(key -> current.weights.byName.get(key)).reversed().thenComparing(Comparator.naturalOrder()))
                .forEach(frame -> {
                    Kind kind = family.kind(frame);
                    if (supported(kind, current.measure(frame), current.counts.partial)) {
                        best.putIfAbsent(kind, frame);
                    }
                });
        if (!best.isEmpty()) {
            long width = end - start;
            var prior = start >= width ? observe(family, start - width, start, reader) : null;
            best.forEach((kind, frame) -> findings.add(new Finding(kind, family.weightType, frame, current.measure(frame),
                    prior != null && prior.state() == State.MEASURED ? prior.measure(frame) : null)));
        }
        return state;
    }

    private static boolean supported(Kind kind, Measurement measure, boolean partialCount) {
        if (measure.samples < MIN_SAMPLES || measure.weightNs < 100_000_000 || measure.weightNs < Math.ceilDiv(measure.totalNs, 5)) {
            return false;
        }
        // A mutex event measures cumulative wait, with its own count. Count and delay can have different stack distributions.
        long events = partialCount ? measure.totalSamples : measure.samples;
        return kind != Kind.LOCK_CONTENTION || measure.weightNs / events >= 1_000_000;
    }

    private static Pair observe(Family family, long start, long end, ReadGraph reader) {
        return new Pair(symbols(family, reader.read(start, end, family.weightType)), symbols(family, reader.read(start, end, family.countType)));
    }

    private record Pair(Symbols weights, Symbols counts) {
        State state() {
            if (weights.total == 0 && counts.total == 0) {
                return State.NO_DATA;
            }
            if (weights.total == 0 || counts.total < MIN_SAMPLES) {
                return State.LOW_SUPPORT;
            }
            if (weights.partial || counts.partial) {
                return State.PARTIAL;
            }
            return weights.go && counts.go ? State.MEASURED : State.UNSUPPORTED;
        }

        Measurement measure(String frame) {
            return new Measurement(weights.byName.getOrDefault(frame, 0L), weights.total, counts.byName.getOrDefault(frame, 0L), counts.total);
        }
    }

    private record Symbols(long total, Map<String, Long> byName, boolean partial, boolean go) { }

    private static Symbols symbols(Family family, ServiceProfileFlameGraph graph) {
        var weights = new HashMap<String, Long>();
        var ends = new HashMap<String, Long>();
        boolean partial = false;
        boolean go = false;
        // Flame coordinates represent sample intervals. Union repeated occurrences of a symbol along recursive stacks.
        var ordered = graph.frames().stream().sorted(Comparator.comparingLong(Frame::start)).toList();
        for (var frame : ordered) {
            String name = frame.name();
            partial |= name.equals("other") || name.equals("[unknown]");
            Kind kind = family.kind(name);
            go |= kind != null || name.equals("runtime.main") || name.equals("runtime.goexit")
                    || name.equals("runtime.mcall") || name.equals("runtime.systemstack") || name.equals("runtime.unlock");
            if (kind != null) {
                long end = frame.start() + frame.total();
                long covered = Math.max(frame.start(), ends.getOrDefault(name, 0L));
                if (end > covered) {
                    weights.merge(name, end - covered, Long::sum);
                    ends.put(name, end);
                }
            }
        }
        return new Symbols(graph.total(), weights, partial, go);
    }
}
