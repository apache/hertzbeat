/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;

/**
 * Share an in-flight overview only with an identical request on the same authorized database.
 * One reader per pane bounds concurrent refreshes, including the scoped fallback. No results are cached.
 */
final class GreptimeMapReads<K, V> {
    private final Semaphore admission = new Semaphore(1, true);
    private final Map<Key<K>, FutureTask<V>> running = new ConcurrentHashMap<>();

    private record Key<K>(K request, TelemetrySourceContext.Route route) {
    }

    V read(K request, Supplier<V> load) {
        var key = new Key<>(request, TelemetrySourceContext.capture());
        var task = new FutureTask<>(() -> {
            if (!admission.tryAcquire(2, TimeUnit.SECONDS)) {
                throw new TelemetryStorageUnavailableException();
            }
            try {
                return load.get();
            } finally {
                admission.release();
            }
        });
        var current = running.putIfAbsent(key, task);
        try {
            if (current == null) {
                // The owner stays on the incoming thread so cancellation reaches the warehouse guard.
                task.run();
                return task.get();
            }
            return current.get(20, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new TelemetryStorageUnavailableException();
        } catch (TimeoutException e) {
            throw new TelemetryStorageUnavailableException();
        } catch (ExecutionException e) {
            if (e.getCause() instanceof RuntimeException failure) {
                throw failure;
            }
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw new TelemetryStorageUnavailableException();
        } finally {
            running.remove(key, task);
        }
    }
}
