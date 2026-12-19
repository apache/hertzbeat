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

import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import lombok.extern.slf4j.Slf4j;

/** Collects acknowledged native operands during a single workspace-owned evaluation. */
@Slf4j
public final class GreptimeMetricReads {
    private static final ScopedValue<Set<Operand>> CURRENT = ScopedValue.newInstance();

    private GreptimeMetricReads() {
    }

    /** The actual provider and script sent to it. */
    public record Operand(String provider, String script) {
    }

    /** Runs synchronously under the same trusted database route as the evaluation. */
    @FunctionalInterface
    public interface Recorder {
        void record(String workspace, Set<Operand> reads);
    }

    public static <T> T observe(String workspace, Recorder recorder, Supplier<T> evaluate) {
        if (workspace == null || workspace.isBlank() || recorder == null) {
            return evaluate.get();
        }
        Set<Operand> reads = ConcurrentHashMap.newKeySet();
        T result = ScopedValue.where(CURRENT, reads).call(evaluate::get);
        if (!reads.isEmpty()) {
            try {
                recorder.record(workspace, Set.copyOf(reads));
            } catch (RuntimeException failure) {
                log.warn("Could not record native metric activity: {}", failure.getClass().getSimpleName());
            }
        }
        return result;
    }

    static boolean observing() {
        return CURRENT.isBound();
    }

    static void accepted(QueryExecutor provider, String script) {
        if (observing() && (provider instanceof GreptimePromqlQueryExecutor || provider instanceof GreptimeSqlQueryExecutor)) {
            CURRENT.get().add(new Operand(provider.getDatasource(), script));
        }
    }

    static <T> Callable<T> propagate(Callable<T> operation) {
        if (!observing()) {
            return operation;
        }
        var reads = CURRENT.get();
        return () -> ScopedValue.where(CURRENT, reads).call(operation::call);
    }
}
