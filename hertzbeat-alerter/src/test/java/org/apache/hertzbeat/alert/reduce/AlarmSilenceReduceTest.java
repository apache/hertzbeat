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
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.apache.hertzbeat.alert.dao.AlertSilenceDao;
import org.apache.hertzbeat.alert.notice.AlertNoticeDispatch;
import org.apache.hertzbeat.common.cache.CacheFactory;
import org.apache.hertzbeat.common.entity.alerter.AlertSilence;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mock;
import org.mockito.MockitoAnnotations;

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

        // Create silence rule
        AlertSilence silenceRule = AlertSilence.builder()
                .id(1L)
                .enable(true)
                .matchAll(false)
                .type((byte) 0) // once
                .labels(createLabels("service", "web"))
                .periodStart(LocalDateTime.now().minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(LocalDateTime.now().plusHours(1).atZone(ZoneId.systemDefault()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        when(alertSilenceDao.incrementTimesById(1L)).thenReturn(1);

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));

        assertTrue(alarmSilenceReduce.silenceAlarm(alert));

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(1L);
        verify(alertSilenceDao, never()).save(any());
    }

    @Test
    void whenAlertMatchesOnlySomeSilenceLabels_shouldForwardAlert() {
        AlertSilence silenceRule = AlertSilence.builder()
                .id(3L)
                .enable(true)
                .matchAll(false)
                .type((byte) 0)
                .labels(createLabels("service", "web", "instance", "web-01"))
                .periodStart(LocalDateTime.now().minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(LocalDateTime.now().plusHours(1).atZone(ZoneId.systemDefault()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        when(alertNoticeDispatch.dispatchAlarm(any())).thenReturn(true);

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web", "instance", "web-02"));
        alarmSilenceReduce.silenceAlarm(alert);

        verify(alertNoticeDispatch).dispatchAlarm(alert);
        verify(alertSilenceDao, never()).incrementTimesById(any());
    }

    @Test
    void whenAlertMatchesEverySilenceLabel_shouldNotForwardAlert() {
        AlertSilence silenceRule = AlertSilence.builder()
                .id(4L)
                .enable(true)
                .matchAll(false)
                .type((byte) 0)
                .labels(createLabels("service", "web", "instance", "web-01"))
                .periodStart(LocalDateTime.now().minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(LocalDateTime.now().plusHours(1).atZone(ZoneId.systemDefault()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        when(alertSilenceDao.incrementTimesById(4L)).thenReturn(1);

        GroupAlert alert = createGroupAlert("firing",
                createLabels("service", "web", "instance", "web-01", "severity", "critical"));

        assertTrue(alarmSilenceReduce.silenceAlarm(alert));
        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(4L);
    }

    @Test
    void whenSilenceRuleHasNoLabelsAndNotMatchAll_shouldForwardAlert() {
        AlertSilence silenceRule = AlertSilence.builder()
                .id(5L)
                .enable(true)
                .matchAll(false)
                .type((byte) 0)
                .labels(new HashMap<>())
                .periodStart(LocalDateTime.now().minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(LocalDateTime.now().plusHours(1).atZone(ZoneId.systemDefault()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        alarmSilenceReduce.silenceAlarm(alert);

        verify(alertNoticeDispatch).dispatchAlarm(alert);
        verify(alertSilenceDao, never()).incrementTimesById(any());
    }

    @Test
    void whenMatchingCyclicSilenceRuleShouldNotForwardAlert() {
        ZoneId zone = ZoneId.of("UTC");
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 7, 14, 0, 0, 0, zone);
        AlarmSilenceReduce fixedReduce = new AlarmSilenceReduce(
                alertSilenceDao, alertNoticeDispatch, Clock.fixed(now.toInstant(), zone));
        // Create cyclic silence rule
        AlertSilence silenceRule = AlertSilence.builder()
                .id(2L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1) // cyclic
                .labels(createLabels("service", "web"))
                .periodStart(now.minusMinutes(30))
                .periodEnd(now.plusMinutes(30))
                .days(Collections.singletonList((byte) now.getDayOfWeek().getValue()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        when(alertSilenceDao.incrementTimesById(2L)).thenReturn(1);

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));

        assertTrue(fixedReduce.silenceAlarm(alert));

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(2L);
        verify(alertSilenceDao, never()).save(any());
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
        when(alertSilenceDao.incrementTimesById(3L)).thenReturn(1);

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        assertTrue(alarmSilenceReduce.silenceAlarm(alert));

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(3L);
        verify(alertSilenceDao, never()).save(any());
    }

    @Test
    void whenMatchingCrossMidnightCyclicSilenceRule_shouldNotForwardAlert() {
        ZoneId zone = ZoneId.of("UTC");
        // Monday 23:30 is in the pre-midnight half of Monday's 22:30-02:00 window
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 7, 23, 30, 0, 0, zone);
        AlarmSilenceReduce fixedReduce = new AlarmSilenceReduce(
                alertSilenceDao, alertNoticeDispatch, Clock.fixed(now.toInstant(), zone));
        AlertSilence silenceRule = AlertSilence.builder()
                .id(4L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(ZonedDateTime.of(2026, 12, 7, 22, 30, 0, 0, zone))
                .periodEnd(ZonedDateTime.of(2026, 12, 7, 2, 0, 0, 0, zone))
                .days(Collections.singletonList((byte) now.getDayOfWeek().getValue()))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        when(alertSilenceDao.incrementTimesById(4L)).thenReturn(1);

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        assertTrue(fixedReduce.silenceAlarm(alert));

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(4L);
        verify(alertSilenceDao, never()).save(any());
    }

    @Test
    void whenCrossMidnightCyclicSilenceRuleDoesNotIncludeCurrentDay_shouldForwardAlert() {
        ZoneId zone = ZoneId.of("UTC");
        // Monday 23:30 is in the pre-midnight half, so Sunday-only (7) must not silence it
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 7, 23, 30, 0, 0, zone);
        AlarmSilenceReduce fixedReduce = new AlarmSilenceReduce(
                alertSilenceDao, alertNoticeDispatch, Clock.fixed(now.toInstant(), zone));
        byte previousDay = (byte) now.minusDays(1).getDayOfWeek().getValue();
        AlertSilence silenceRule = AlertSilence.builder()
                .id(5L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(ZonedDateTime.of(2026, 12, 7, 22, 30, 0, 0, zone))
                .periodEnd(ZonedDateTime.of(2026, 12, 7, 2, 0, 0, 0, zone))
                .days(Collections.singletonList(previousDay))
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        fixedReduce.silenceAlarm(alert);

        verify(alertNoticeDispatch).dispatchAlarm(alert);
        verify(alertSilenceDao, never()).incrementTimesById(any());
        verify(alertSilenceDao, never()).save(any());
    }

    @Test
    void whenCrossMidnightCyclicSilenceRuleMatchesPostMidnightOfPreviousDay_shouldSilenceAlert() {
        ZoneId zone = ZoneId.of("UTC");
        // Tuesday 01:00 is in the post-midnight tail of Monday's 22:00-06:00 window
        ZonedDateTime tuesdayEarlyMorning = ZonedDateTime.of(2026, 12, 8, 1, 0, 0, 0, zone);
        AlarmSilenceReduce fixedReduce = new AlarmSilenceReduce(
                alertSilenceDao, alertNoticeDispatch, Clock.fixed(tuesdayEarlyMorning.toInstant(), zone));

        AlertSilence silenceRule = AlertSilence.builder()
                .id(7L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(ZonedDateTime.of(2026, 12, 7, 22, 0, 0, 0, zone))
                .periodEnd(ZonedDateTime.of(2026, 12, 7, 6, 0, 0, 0, zone))
                .days(Collections.singletonList((byte) 1)) // Monday
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        when(alertSilenceDao.incrementTimesById(7L)).thenReturn(1);

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        assertTrue(fixedReduce.silenceAlarm(alert));

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(7L);
        verify(alertSilenceDao, never()).save(any());
    }

    @Test
    void whenCrossMidnightCyclicSilenceRulePostMidnightPreviousDayExcluded_shouldForwardAlert() {
        ZoneId zone = ZoneId.of("UTC");
        // Monday 01:00 belongs to Sunday's overnight window, not Monday's 22:00-06:00 window
        ZonedDateTime mondayEarlyMorning = ZonedDateTime.of(2026, 12, 7, 1, 0, 0, 0, zone);
        AlarmSilenceReduce fixedReduce = new AlarmSilenceReduce(
                alertSilenceDao, alertNoticeDispatch, Clock.fixed(mondayEarlyMorning.toInstant(), zone));

        AlertSilence silenceRule = AlertSilence.builder()
                .id(8L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(ZonedDateTime.of(2026, 12, 7, 22, 0, 0, 0, zone))
                .periodEnd(ZonedDateTime.of(2026, 12, 7, 6, 0, 0, 0, zone))
                .days(Collections.singletonList((byte) 1)) // Monday only
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        fixedReduce.silenceAlarm(alert);

        verify(alertNoticeDispatch).dispatchAlarm(alert);
        verify(alertSilenceDao, never()).incrementTimesById(any());
        verify(alertSilenceDao, never()).save(any());
    }

    @Test
    void whenCrossMidnightCyclicSilenceRuleWrapsSundayToMonday_shouldSilenceAlert() {
        ZoneId zone = ZoneId.of("UTC");
        // Monday 01:00 is in the post-midnight tail of Sunday's (7) 23:00-02:00 window
        ZonedDateTime mondayEarlyMorning = ZonedDateTime.of(2026, 12, 7, 1, 0, 0, 0, zone);
        AlarmSilenceReduce fixedReduce = new AlarmSilenceReduce(
                alertSilenceDao, alertNoticeDispatch, Clock.fixed(mondayEarlyMorning.toInstant(), zone));

        AlertSilence silenceRule = AlertSilence.builder()
                .id(9L)
                .enable(true)
                .matchAll(false)
                .type((byte) 1)
                .labels(createLabels("service", "web"))
                .periodStart(ZonedDateTime.of(2026, 12, 6, 23, 0, 0, 0, zone))
                .periodEnd(ZonedDateTime.of(2026, 12, 6, 2, 0, 0, 0, zone))
                .days(Collections.singletonList((byte) 7)) // Sunday
                .times(0)
                .build();

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenReturn(Collections.singletonList(silenceRule));
        when(alertSilenceDao.incrementTimesById(9L)).thenReturn(1);

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        assertTrue(fixedReduce.silenceAlarm(alert));

        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
        verify(alertSilenceDao).incrementTimesById(9L);
        verify(alertSilenceDao, never()).save(any());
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
        verify(alertSilenceDao, never()).incrementTimesById(any());
        verify(alertSilenceDao, never()).save(any());
    }

    @Test
    void concurrentCacheMissesWithSeparateEntityCopiesIncrementPersistedCounterByTwo() throws Exception {
        long silenceId = 42L;
        int initialTimes = 5;
        LocalDateTime now = LocalDateTime.now();
        AtomicInteger persistedTimes = new AtomicInteger(initialTimes);
        List<AlertSilence> loadedCopies = new CopyOnWriteArrayList<>();
        CyclicBarrier cacheMissBarrier = new CyclicBarrier(2);

        when(alertSilenceDao.findAlertSilencesByEnableTrue()).thenAnswer(invocation -> {
            AlertSilence copy = AlertSilence.builder()
                    .id(silenceId)
                    .name("silence-concurrent")
                    .enable(true)
                    .matchAll(false)
                    .type((byte) 0)
                    .labels(createLabels("service", "web"))
                    .periodStart(now.minusHours(1).atZone(ZoneId.systemDefault()))
                    .periodEnd(now.plusHours(1).atZone(ZoneId.systemDefault()))
                    .times(persistedTimes.get())
                    .build();
            loadedCopies.add(copy);
            cacheMissBarrier.await(5, TimeUnit.SECONDS);
            return Collections.singletonList(copy);
        });
        when(alertSilenceDao.incrementTimesById(silenceId)).thenAnswer(invocation -> {
            persistedTimes.incrementAndGet();
            return 1;
        });
        when(alertSilenceDao.save(any(AlertSilence.class))).thenAnswer(invocation -> {
            AlertSilence entity = invocation.getArgument(0);
            persistedTimes.set(entity.getTimes());
            return entity;
        });

        GroupAlert alert = createGroupAlert("firing", createLabels("service", "web"));
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> first = executor.submit(() -> alarmSilenceReduce.silenceAlarm(alert));
            Future<Boolean> second = executor.submit(() -> alarmSilenceReduce.silenceAlarm(alert));

            assertTrue(first.get(5, TimeUnit.SECONDS));
            assertTrue(second.get(5, TimeUnit.SECONDS));
        } finally {
            executor.shutdownNow();
        }

        assertEquals(2, loadedCopies.size());
        assertNotSame(loadedCopies.get(0), loadedCopies.get(1));
        assertEquals(initialTimes + 2, persistedTimes.get());
        verify(alertSilenceDao, times(2)).incrementTimesById(silenceId);
        verify(alertSilenceDao, never()).save(any());
        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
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
