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

package org.apache.hertzbeat.alert.reduce;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.LongAdder;

import org.apache.hertzbeat.alert.dao.AlertSilenceDao;
import org.apache.hertzbeat.alert.notice.AlertNoticeDispatch;
import org.apache.hertzbeat.common.cache.CacheFactory;
import org.apache.hertzbeat.common.entity.alerter.AlertSilence;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * Test for {@link AlarmSilenceReduce}
 */
class AlarmSilenceReduceTest {

    @Mock
    private AlertSilenceDao alertSilenceDao;

    @Mock
    private AlertNoticeDispatch alertNoticeDispatch;

    private AlarmSilenceReduce alarmSilenceReduce;

    @BeforeEach
    void setUp() {
        MockitoAnnotations.openMocks(this);
        CacheFactory.clearAlertSilenceCache();
        alarmSilenceReduce = new AlarmSilenceReduce(alertSilenceDao, alertNoticeDispatch);
    }

    @Test
    void whenNoSilenceRules_shouldForwardAlert() {
        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.emptyList());

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);

        verify(alertNoticeDispatch).dispatchAlarm(alert);
    }

    @Test
    void whenMatchingSilenceRule_shouldNotForwardAlert() {
        AlertSilence silenceRule = createActiveOnceRule(1L);

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);
        verify(alertSilenceDao, never()).incrementTimesById(any(), anyInt());

        alarmSilenceReduce.flushSilenceCounters();

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(1L, 1);
        assertTrue(pendingDeltas().isEmpty());
    }

    @Test
    void whenMatchingCyclicSilenceRuleShouldNotForwardAlert() {
        LocalDateTime now = LocalDateTime.now();
        AlertSilence silenceRule = AlertSilence.builder()
                .id(2L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1) // cyclic
                .labels(createLabels("service", "web"))
                .periodStart(now.minusMinutes(30).atZone(ZoneId.systemDefault()))
                .periodEnd(now.plusMinutes(30).atZone(ZoneId.systemDefault()))
                .days(Collections.singletonList((byte) now.getDayOfWeek().getValue()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.flushSilenceCounters();

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(2L, 1);
        assertTrue(pendingDeltas().isEmpty());
    }

    @Test
    void whenCyclicSilenceRuleTimeMatchesButDateDifferent_shouldNotForwardAlert() {
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime yesterday = now.minusDays(1);
        LocalDateTime start = yesterday.withHour(now.getHour())
                .withMinute(Math.max(0, now.getMinute() - 10))
                .withSecond(0)
                .withNano(0);
        LocalDateTime end = yesterday.withHour(now.getHour())
                .withMinute(Math.min(59, now.getMinute() + 10))
                .withSecond(59)
                .withNano(0);

        AlertSilence silenceRule = AlertSilence.builder()
                .id(3L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(start.atZone(ZoneId.systemDefault()))
                .periodEnd(end.atZone(ZoneId.systemDefault()))
                .days(Collections.singletonList((byte) now.getDayOfWeek().getValue()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.flushSilenceCounters();

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(3L, 1);
    }

    @Test
    void whenMatchingCrossMidnightCyclicSilenceRule_shouldNotForwardAlert() {
        LocalDateTime now = LocalDateTime.now();
        AlertSilence silenceRule = AlertSilence.builder()
                .id(4L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(now.minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(now.minusHours(2).atZone(ZoneId.systemDefault()))
                .days(Collections.singletonList((byte) now.getDayOfWeek().getValue()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.flushSilenceCounters();

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(4L, 1);
    }

    @Test
    void whenCrossMidnightCyclicSilenceRuleDoesNotIncludeCurrentDay_shouldForwardAlert() {
        LocalDateTime now = LocalDateTime.now();
        byte previousDay = (byte) now.minusDays(1).getDayOfWeek().getValue();
        AlertSilence silenceRule = AlertSilence.builder()
                .id(5L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(now.minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(now.minusHours(2).atZone(ZoneId.systemDefault()))
                .days(Collections.singletonList(previousDay))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);

        verify(alertNoticeDispatch).dispatchAlarm(alert);
        verify(alertSilenceDao, never()).incrementTimesById(any(), anyInt());
    }

    @Test
    void whenSilenceRuleExpired_shouldForwardAlert() {
        AlertSilence silenceRule = AlertSilence.builder()
                .id(6L)
                .enable(true)
                .matchAll(false)
                .type((byte) 0)
                .labels(createLabels("service", "web"))
                .periodStart(LocalDateTime.now().minusHours(2).atZone(ZoneId.systemDefault()))
                .periodEnd(LocalDateTime.now().minusHours(1).atZone(ZoneId.systemDefault()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);

        verify(alertNoticeDispatch).dispatchAlarm(alert);
        verify(alertSilenceDao, never()).incrementTimesById(any(), anyInt());
    }

    @Test
    void matchingHitsAccumulateAndFlushInSingleIncrement() {
        AlertSilence silenceRule = createActiveOnceRule(7L);
        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));

        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.silenceAlarm(alert);

        verify(alertSilenceDao, never()).incrementTimesById(any(), anyInt());
        assertEquals(2, silenceRule.getTimes());

        alarmSilenceReduce.flushSilenceCounters();

        verify(alertSilenceDao, times(1)).incrementTimesById(7L, 2);
        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        assertTrue(pendingDeltas().isEmpty());
    }

    @Test
    void concurrentHitsAccumulateAndFlushOnce() throws InterruptedException {
        AlertSilence silenceRule = createActiveOnceRule(8L);
        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(List.of(silenceRule));
        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));

        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch done = new CountDownLatch(2);
        try {
            for (int i = 0; i < 2; i++) {
                executor.submit(() -> {
                    try {
                        start.await();
                        for (int j = 0; j < 50; j++) {
                            alarmSilenceReduce.silenceAlarm(alert);
                        }
                    } catch (InterruptedException exception) {
                        Thread.currentThread().interrupt();
                    } finally {
                        done.countDown();
                    }
                });
            }
            start.countDown();
            assertTrue(done.await(10, TimeUnit.SECONDS));
        } finally {
            executor.shutdownNow();
        }

        alarmSilenceReduce.flushSilenceCounters();

        assertEquals(100, silenceRule.getTimes());
        verify(alertSilenceDao, times(1)).incrementTimesById(8L, 100);
        assertTrue(pendingDeltas().isEmpty());
    }

    @Test
    void consecutiveHitFlushCyclesDoNotLeaveResidualIncrements() {
        AlertSilence silenceRule = createActiveOnceRule(9L);
        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(List.of(silenceRule));
        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));

        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.flushSilenceCounters();
        assertTrue(pendingDeltas().isEmpty());

        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.flushSilenceCounters();

        verify(alertSilenceDao, times(2)).incrementTimesById(9L, 1);
        assertTrue(pendingDeltas().isEmpty());
    }

    @Test
    void failedFlushRestoresDeltaAndRetriesNextFlush() {
        AlertSilence silenceRule = createActiveOnceRule(10L);
        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(List.of(silenceRule));
        doThrow(new RuntimeException("database unavailable"))
                .when(alertSilenceDao).incrementTimesById(10L, 1);
        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));

        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.flushSilenceCounters();

        verify(alertSilenceDao).incrementTimesById(10L, 1);
        assertEquals(1, pendingDeltas().size());

        doReturn(1).when(alertSilenceDao).incrementTimesById(10L, 1);
        alarmSilenceReduce.flushSilenceCounters();

        verify(alertSilenceDao, times(2)).incrementTimesById(10L, 1);
        assertTrue(pendingDeltas().isEmpty());
    }

    @Test
    void silenceRuleWithoutIdSkipsPendingDeltaPersistence() {
        AlertSilence silenceRule = AlertSilence.builder()
                .enable(true)
                .matchAll(false)
                .type((byte) 0)
                .labels(createLabels("service", "web"))
                .periodStart(LocalDateTime.now().minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(LocalDateTime.now().plusHours(1).atZone(ZoneId.systemDefault()))
                .times(0)
                .build();
        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(List.of(silenceRule));
        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));

        alarmSilenceReduce.silenceAlarm(alert);
        alarmSilenceReduce.flushSilenceCounters();

        assertEquals(1, silenceRule.getTimes());
        verify(alertSilenceDao, never()).incrementTimesById(any(), anyInt());
        assertTrue(pendingDeltas().isEmpty());
    }

    private AlertSilence createActiveOnceRule(Long id) {
        return AlertSilence.builder()
                .id(id)
                .enable(true)
                .matchAll(false)
                .type((byte) 0)
                .labels(createLabels("service", "web"))
                .periodStart(LocalDateTime.now().minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(LocalDateTime.now().plusHours(1).atZone(ZoneId.systemDefault()))
                .times(0)
                .build();
    }

    @SuppressWarnings("unchecked")
    private Map<Long, LongAdder> pendingDeltas() {
        return (Map<Long, LongAdder>) ReflectionTestUtils.getField(alarmSilenceReduce, "pendingHitDeltas");
    }

    private GroupAlert createGroupAlert(String status, Map<String, String> labels) {
        return GroupAlert.builder()
                .status(status)
                .groupLabels(labels)
                .commonLabels(labels)
                .build();
    }

    private Map<String, String> createLabels(String... keyValues) {
        Map<String, String> labels = new HashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) {
            labels.put(keyValues[i], keyValues[i + 1]);
        }
        return labels;
    }
}
