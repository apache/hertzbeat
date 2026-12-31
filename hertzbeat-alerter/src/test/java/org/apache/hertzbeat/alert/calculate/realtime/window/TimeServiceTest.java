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

package org.apache.hertzbeat.alert.calculate.realtime.window;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link TimeService}
 */
class TimeServiceTest {

    private TimeService timeService;

    @BeforeEach
    void setUp() {
        timeService = new TimeService(Collections.emptyList());
    }

    @AfterEach
    void tearDown() {
        if (timeService != null) {
            timeService.stop();
        }
    }

    private void broadcast() {
        ReflectionTestUtils.invokeMethod(timeService, "broadcastWatermark");
    }

    @Test
    void testIsValidTimestamp() {
        // Given
        long currentTime = System.currentTimeMillis();
        long validFutureTime = currentTime + 30_000; // 30 seconds in future
        long validPastTime = currentTime - 60_000; // 1 minute in past
        long invalidFutureTime = currentTime + 120_000; // 2 minutes in future (exceeds 1 minute limit)
        long invalidPastTime = currentTime - 25 * 60 * 60 * 1000; // 25 hours in past (exceeds 24 hours limit)

        // When & Then
        assertAll(
            () -> assertTrue(timeService.isValidTimestamp(currentTime)),
            () -> assertTrue(timeService.isValidTimestamp(validFutureTime)),
            () -> assertTrue(timeService.isValidTimestamp(validPastTime)),
            () -> assertFalse(timeService.isValidTimestamp(invalidFutureTime)),
            () -> assertFalse(timeService.isValidTimestamp(invalidPastTime))
        );
    }

    @Test
    void testIsLateData() {
        // Given
        timeService.updateMaxTimestamp(System.currentTimeMillis());
        broadcast();

        // When & Then
        long currentWatermark = timeService.getCurrentWatermark();
        assertTrue(currentWatermark > 0);
        assertTrue(timeService.isLateData(currentWatermark - 1000));
        assertFalse(timeService.isLateData(currentWatermark + 1000));
    }

    @Test
    void testUpdateMaxTimestamp() {
        // When
        timeService.updateMaxTimestamp(1000L);
        timeService.updateMaxTimestamp(2000L);
        timeService.updateMaxTimestamp(1500L);

        // Then - The max timestamp should be the highest value, and a broadcast keeps it
        assertEquals(2000L, timeService.getMaxTimestamp());
        broadcast();
        assertEquals(2000L, timeService.getMaxTimestamp());
    }

    @Test
    void testWatermarkBroadcastWithRealTimestamps() throws InterruptedException {
        // Given
        BlockingQueue<Long> receivedWatermarks = new LinkedBlockingQueue<>();
        timeService.addWatermarkListener(watermark -> receivedWatermarks.add(watermark.getTimestamp()));
        long testTimestamp = System.currentTimeMillis();
        timeService.updateMaxTimestamp(testTimestamp);

        // When - the scheduler's first run happens right after start
        timeService.start();

        // Then - the first run and the next periodic run each broadcast
        assertEquals(testTimestamp - TimeService.DEFAULT_WATERMARK_DELAY_MS,
                receivedWatermarks.poll(10, TimeUnit.SECONDS), "Should receive the first watermark within 10 seconds");
        timeService.updateMaxTimestamp(testTimestamp + 1000);
        assertEquals(testTimestamp + 1000 - TimeService.DEFAULT_WATERMARK_DELAY_MS,
                receivedWatermarks.poll(10, TimeUnit.SECONDS), "Should receive the next periodic watermark within 10 seconds");
    }

    @Test
    void testWatermarkMonotonicProperty() {
        // Given
        List<Long> receivedWatermarks = new ArrayList<>();
        timeService.addWatermarkListener(watermark -> receivedWatermarks.add(watermark.getTimestamp()));
        long baseTime = System.currentTimeMillis();

        // When - Update with increasing timestamps
        timeService.updateMaxTimestamp(baseTime);
        broadcast();
        timeService.updateMaxTimestamp(baseTime + 40_000);
        broadcast();
        broadcast();

        // Then
        assertEquals(List.of(baseTime - TimeService.DEFAULT_WATERMARK_DELAY_MS,
                baseTime + 40_000 - TimeService.DEFAULT_WATERMARK_DELAY_MS), receivedWatermarks);
    }

    @Test
    void testListenerExceptionHandling() {
        // Given
        AtomicInteger successfulCalls = new AtomicInteger(0);
        timeService.addWatermarkListener(watermark -> {
            throw new RuntimeException("Test exception");
        });
        timeService.addWatermarkListener(watermark -> successfulCalls.incrementAndGet());

        // When
        timeService.updateMaxTimestamp(System.currentTimeMillis());
        broadcast();

        // Then - Normal listener should still work despite faulty listener
        assertEquals(1, successfulCalls.get(), "Normal listener should be called successfully");
    }

    @Test
    void testGetCurrentWatermark() throws InterruptedException {
        // Given
        BlockingQueue<Long> receivedWatermarks = new LinkedBlockingQueue<>();
        timeService.addWatermarkListener(watermark -> receivedWatermarks.add(watermark.getTimestamp()));
        timeService.start();

        // Initially watermark should be 0
        assertEquals(0, timeService.getCurrentWatermark());

        // When
        long testTimestamp = System.currentTimeMillis();
        timeService.updateMaxTimestamp(testTimestamp);

        // Then - the scheduler advances the watermark on its own
        long expectedWatermark = testTimestamp - TimeService.DEFAULT_WATERMARK_DELAY_MS;
        assertEquals(expectedWatermark, receivedWatermarks.poll(6, TimeUnit.SECONDS));
        assertEquals(expectedWatermark, timeService.getCurrentWatermark());
    }

    @Test
    void testZeroTimestampHandling() {
        // Given
        AtomicInteger callCount = new AtomicInteger(0);
        timeService.addWatermarkListener(watermark -> callCount.incrementAndGet());

        // When - Update with zero timestamp
        timeService.updateMaxTimestamp(0);
        broadcast();
        broadcast();

        // Then - No watermark should be broadcast for zero timestamp
        assertEquals(0, callCount.get());
        assertEquals(0, timeService.getCurrentWatermark());
    }

    @Test
    void testNegativeTimestampHandling() {
        // Given
        AtomicInteger callCount = new AtomicInteger(0);
        timeService.addWatermarkListener(watermark -> callCount.incrementAndGet());

        // When - Update with negative timestamp
        timeService.updateMaxTimestamp(-1000L);
        broadcast();
        broadcast();

        // Then - No watermark should be broadcast for negative timestamp
        assertEquals(0, callCount.get());
        assertEquals(0, timeService.getCurrentWatermark());
    }

    @Test
    void testIdleWatermarkAdvancesAfterIdleTimeout() {
        long baseTime = 1_000_000L;
        MutableClock clock = new MutableClock(baseTime);
        List<Long> receivedWatermarks = new ArrayList<>();
        TimeService service = new TimeService(List.of(
                watermark -> receivedWatermarks.add(watermark.getTimestamp())));
        service.setClock(clock);
        try {
            service.updateMaxTimestamp(baseTime);
            service.broadcastWatermark();
            assertEquals(List.of(baseTime - TimeService.DEFAULT_WATERMARK_DELAY_MS), receivedWatermarks);

            clock.advance(TimeService.IDLE_WATERMARK_TIMEOUT_MS - 1);
            service.broadcastWatermark();
            assertEquals(1, receivedWatermarks.size());

            clock.advance(1 + 5_000);
            service.broadcastWatermark();
            long idleWatermark = baseTime + 5_000;
            assertEquals(idleWatermark, receivedWatermarks.get(receivedWatermarks.size() - 1));
            assertTrue(service.isLateData(idleWatermark - 1));
            assertFalse(service.isLateData(idleWatermark));

            clock.advance(5_000);
            service.broadcastWatermark();
            assertEquals(baseTime + 10_000, receivedWatermarks.get(receivedWatermarks.size() - 1));
        } finally {
            service.stop();
        }
    }

    @Test
    void testHistoricalEventsDoNotAdvanceWatermarkWhileStreamIsActive() {
        long baseTime = 1_000_000L;
        MutableClock clock = new MutableClock(baseTime);
        List<Long> receivedWatermarks = new ArrayList<>();
        TimeService service = new TimeService(List.of(
                watermark -> receivedWatermarks.add(watermark.getTimestamp())));
        service.setClock(clock);
        try {
            service.updateMaxTimestamp(baseTime);
            service.broadcastWatermark();
            clock.advance(25_000);
            service.broadcastWatermark();
            assertEquals(1, receivedWatermarks.size());

            service.updateMaxTimestamp(baseTime);
            clock.advance(10_000);
            service.broadcastWatermark();
            assertEquals(1, receivedWatermarks.size());

            clock.advance(20_000);
            service.broadcastWatermark();
            assertEquals(baseTime, receivedWatermarks.get(receivedWatermarks.size() - 1));
        } finally {
            service.stop();
        }
    }

    @Test
    void testIdleWatermarkForHistoricalEventsAdvancesFromMaxTimestamp() {
        long maxEventTime = 1_000_000L;
        long initialWallClock = maxEventTime + 10_000_000L;
        MutableClock clock = new MutableClock(initialWallClock);
        List<Long> receivedWatermarks = new ArrayList<>();
        TimeService service = new TimeService(List.of(
                watermark -> receivedWatermarks.add(watermark.getTimestamp())));
        service.setClock(clock);
        try {
            service.updateMaxTimestamp(maxEventTime);
            service.broadcastWatermark();
            assertEquals(maxEventTime - TimeService.DEFAULT_WATERMARK_DELAY_MS,
                    receivedWatermarks.get(receivedWatermarks.size() - 1));

            clock.advance(TimeService.IDLE_WATERMARK_TIMEOUT_MS);
            service.broadcastWatermark();
            assertEquals(maxEventTime, receivedWatermarks.get(receivedWatermarks.size() - 1));

            clock.advance(5_000);
            service.broadcastWatermark();
            assertEquals(maxEventTime + 5_000, receivedWatermarks.get(receivedWatermarks.size() - 1));
        } finally {
            service.stop();
        }
    }

    private static final class MutableClock extends Clock {
        private long millis;

        private MutableClock(long millis) {
            this.millis = millis;
        }

        private void advance(long deltaMillis) {
            millis += deltaMillis;
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(millis);
        }

        @Override
        public long millis() {
            return millis;
        }
    }
}
