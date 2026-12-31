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


package org.apache.hertzbeat.collector.collect.common.cache;

import com.google.common.util.concurrent.ThreadFactoryBuilder;
import com.googlecode.concurrentlinkedhashmap.ConcurrentLinkedHashMap;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import lombok.extern.slf4j.Slf4j;

/**
 * Singleton LRU global resource cache for client-server connections
 */
@Slf4j
public class GlobalConnectionCache {

    /**
     * Default cache time: 600 seconds
     */
    private static final long DEFAULT_CACHE_TIMEOUT = 600 * 1000L;

    /**
     * Object cache
     */
    private final ConcurrentLinkedHashMap<Object, CacheEntry> cacheMap;

    private final ScheduledExecutorService scheduledExecutor;

    private final ExecutorService cleanupExecutor;

    private final ScheduledDispatchTask cleanupTask;

    /**
     * Private constructor to prevent instantiation
     */
    private GlobalConnectionCache() {
        this(true);
    }

    GlobalConnectionCache(boolean autoStart) {
        cacheMap = new ConcurrentLinkedHashMap.Builder<Object, CacheEntry>()
                .maximumWeightedCapacity(Integer.MAX_VALUE)
                .listener((key, value) -> {
                    closeEntry(key, value);
                    log.info("GlobalConnectionCache discarded key: {}, value: {}.", key, value);
                })
                .build();
        this.scheduledExecutor = createCacheMonitorScheduler();
        this.cleanupExecutor = createCleanupExecutor();
        this.cleanupTask = new ScheduledDispatchTask(cleanupExecutor, this::runCleanTimeoutOrUnHealthyCache);
        if (autoStart) {
            initCacheMonitor();
            Runtime.getRuntime().addShutdownHook(new Thread(this::destroy));
        }
    }

    /**
     * Holder class for lazy-loaded singleton instance
     */
    private static class Holder {
        private static final GlobalConnectionCache INSTANCE = new GlobalConnectionCache();
    }

    /**
     * Get the singleton instance
     *
     * @return GlobalConnectionCache instance
     */
    public static GlobalConnectionCache getInstance() {
        return Holder.INSTANCE;
    }

    /**
     * Initialize the cache monitor for cleaning up expired connections
     */
    private void initCacheMonitor() {
        scheduledExecutor.scheduleWithFixedDelay(this::dispatchCleanupCache, 2, 100, TimeUnit.SECONDS);
    }

    /**
     * Clean and remove timeout or unhealthy cache entries
     */
    void dispatchCleanupCache() {
        cleanupTask.dispatch();
    }

    void beforeCleanTimeoutOrUnHealthyCacheRun() {
    }

    void destroy() {
        scheduledExecutor.shutdownNow();
        cleanupExecutor.shutdownNow();
    }

    private ScheduledExecutorService createCacheMonitorScheduler() {
        ThreadFactory threadFactory = new ThreadFactoryBuilder()
                .setNameFormat("connection-cache-timeout-detector-%d")
                .setDaemon(true)
                .build();
        return Executors.newSingleThreadScheduledExecutor(threadFactory);
    }

    private ExecutorService createCleanupExecutor() {
        return Executors.newThreadPerTaskExecutor(Thread.ofVirtual()
                .name("connection-cache-cleaner-vt-", 0)
                .uncaughtExceptionHandler((thread, throwable) ->
                        log.error("Connection cache cleanup has uncaughtException.", throwable))
                .factory());
    }

    private void runCleanTimeoutOrUnHealthyCache() {
        beforeCleanTimeoutOrUnHealthyCacheRun();
        try {
            cacheMap.forEach((key, entry) -> {
                long currentTime = System.currentTimeMillis();
                if (entry.isExpired(currentTime)) {
                    log.warn("[GlobalConnectionCache] Cleaning timeout cache, key {}", key);
                    if (cacheMap.remove(key, entry)) {
                        closeEntry(key, entry);
                    }
                }
            });
        } catch (Exception e) {
            log.error("[GlobalConnectionCache] Error cleaning timeout cache: {}", e.getMessage(), e);
        }
    }

    /**
     * Add or update cache entry
     *
     * @param key      Cache key
     * @param value    Cache value
     * @param timeDiff Cache time in milliseconds
     */
    public void addCache(Object key, AbstractConnection<?> value, Long timeDiff) {
        long timeout = timeDiff == null ? DEFAULT_CACHE_TIMEOUT : timeDiff;
        CacheEntry newEntry = new CacheEntry(value, System.currentTimeMillis(), timeout);
        CacheEntry previous = cacheMap.put(key, newEntry);
        if (previous != null) {
            closeEntry(key, previous);
        }
    }

    /**
     * Add or update cache entry with default timeout
     *
     * @param key   Cache key
     * @param value Cache value
     */
    public void addCache(Object key, AbstractConnection<?> value) {
        addCache(key, value, DEFAULT_CACHE_TIMEOUT);
    }

    /**
     * Get cache by key
     *
     * @param key          Cache key
     * @param refreshCache Whether to refresh the cache timeout
     * @return Optional containing the cached connection if present and valid
     */
    public Optional<AbstractConnection<?>> getCache(Object key, boolean refreshCache) {
        CacheEntry entry = cacheMap.get(key);
        if (entry == null) {
            log.info("[GlobalConnectionCache] Cache miss for key {}.", key);
            return Optional.empty();
        }
        long currentTime = System.currentTimeMillis();
        if (entry.isExpired(currentTime)) {
            log.warn("[GlobalConnectionCache] Cache entry expired for key {}.", key);
            if (cacheMap.remove(key, entry)) {
                closeEntry(key, entry);
            }
            return Optional.empty();
        }
        if (refreshCache) {
            entry.refresh(currentTime);
        }
        return Optional.of(entry.connection);
    }

    /**
     * Remove cache by key
     *
     * @param key Cache key
     */
    public void removeCache(Object key) {
        CacheEntry value = cacheMap.remove(key);
        if (value != null) {
            closeEntry(key, value);
        }
    }

    /**
     * Remove and close an entry only if it still holds the expected connection instance.
     *
     * @param key cache key
     * @param expected connection observed by the caller
     * @return whether the expected connection was removed
     */
    public boolean removeCache(Object key, AbstractConnection<?> expected) {
        CacheEntry entry = cacheMap.get(key);
        if (entry == null || entry.connection != expected || !cacheMap.remove(key, entry)) {
            return false;
        }
        closeEntry(key, entry);
        return true;
    }

    private void closeEntry(Object key, CacheEntry entry) {
        try {
            entry.close();
        } catch (Exception e) {
            log.error("Connection close error for key {}: {}", key, e.getMessage(), e);
        }
    }

    /** Each insertion has a distinct identity for atomic conditional removal. */
    private static final class CacheEntry implements AutoCloseable {

        private final AbstractConnection<?> connection;

        private final long timeoutMillis;

        private volatile long lastAccessTime;

        private CacheEntry(AbstractConnection<?> connection, long nowMillis, long timeoutMillis) {
            this.connection = Objects.requireNonNull(connection);
            this.lastAccessTime = nowMillis;
            this.timeoutMillis = timeoutMillis;
        }

        private boolean isExpired(long nowMillis) {
            return nowMillis - lastAccessTime > timeoutMillis;
        }

        private void refresh(long nowMillis) {
            this.lastAccessTime = nowMillis;
        }

        @Override
        public void close() throws Exception {
            connection.close();
        }

        @Override
        public String toString() {
            return connection.toString();
        }
    }

    private static final class ScheduledDispatchTask {

        private final ExecutorService executor;

        private final Runnable task;

        private boolean running;

        private int pendingRuns;

        private ScheduledDispatchTask(ExecutorService executor, Runnable task) {
            this.executor = executor;
            this.task = task;
        }

        private void dispatch() {
            boolean shouldSchedule;
            synchronized (this) {
                pendingRuns++;
                shouldSchedule = !running;
                if (shouldSchedule) {
                    running = true;
                }
            }
            if (shouldSchedule) {
                scheduleRun();
            }
        }

        private void scheduleRun() {
            executor.execute(this::runOnce);
        }

        private void runOnce() {
            try {
                task.run();
            } finally {
                scheduleNextIfNeeded();
            }
        }

        private void scheduleNextIfNeeded() {
            boolean shouldSchedule;
            synchronized (this) {
                pendingRuns = Math.max(0, pendingRuns - 1);
                shouldSchedule = pendingRuns > 0;
                if (!shouldSchedule) {
                    running = false;
                    return;
                }
            }
            scheduleRun();
        }
    }
}
