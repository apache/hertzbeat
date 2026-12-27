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
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.lang.reflect.Proxy;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.alert.dao.AlertSilenceDao;
import org.apache.hertzbeat.alert.notice.AlertNoticeDispatch;
import org.apache.hertzbeat.common.cache.CacheFactory;
import org.apache.hertzbeat.common.entity.alerter.AlertSilence;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringBootConfiguration;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Real H2 concurrency regression test for {@link AlarmSilenceReduce} and {@link AlertSilenceDao}.
 */
@DataJpaTest(properties = {
    "spring.jpa.hibernate.ddl-auto=create-drop",
    "spring.flyway.enabled=false"
})
@EntityScan(basePackages = "org.apache.hertzbeat.common.entity")
@EnableJpaRepositories(basePackageClasses = AlertSilenceDao.class)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class AlarmSilenceReduceConcurrencyTest {

    @Autowired
    private AlertSilenceDao alertSilenceDao;

    @MockitoBean
    private AlertNoticeDispatch alertNoticeDispatch;

    private final ExecutorService executor = Executors.newFixedThreadPool(2);

    @BeforeEach
    void setUp() {
        CacheFactory.clearAlertSilenceCache();
        alertSilenceDao.deleteAll();
    }

    @AfterEach
    void tearDown() {
        CacheFactory.clearAlertSilenceCache();
        executor.shutdownNow();
    }

    @Test
    void concurrentCacheMissesWithSeparateEntityCopiesIncrementPersistedCounterByTwo() throws Exception {
        int initialTimes = 5;
        AlertSilence saved = alertSilenceDao.saveAndFlush(createActiveSilence("silence-concurrent", initialTimes));
        List<AlertSilence> loadedCopies = new CopyOnWriteArrayList<>();
        CyclicBarrier cacheMissBarrier = new CyclicBarrier(2);
        AlertSilenceDao barrierDao = wrapWithCacheMissBarrier(alertSilenceDao, cacheMissBarrier, loadedCopies);
        AlarmSilenceReduce alarmSilenceReduce = new AlarmSilenceReduce(barrierDao, alertNoticeDispatch);
        GroupAlert alert = createGroupAlert();

        Future<Boolean> first = executor.submit(() -> alarmSilenceReduce.silenceAlarm(alert));
        Future<Boolean> second = executor.submit(() -> alarmSilenceReduce.silenceAlarm(alert));

        assertTrue(first.get(5, TimeUnit.SECONDS));
        assertTrue(second.get(5, TimeUnit.SECONDS));

        assertEquals(2, loadedCopies.size());
        assertNotSame(loadedCopies.get(0), loadedCopies.get(1));
        assertEquals(saved.getId(), loadedCopies.get(0).getId());
        assertEquals(saved.getId(), loadedCopies.get(1).getId());

        AlertSilence reloaded = alertSilenceDao.findById(saved.getId()).orElseThrow();
        assertEquals(initialTimes + 2, reloaded.getTimes());
        assertEquals("silence-concurrent", reloaded.getName());
        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
    }

    @Test
    void concurrentCacheMissesStartingFromNullTimesPersistTwo() throws Exception {
        AlertSilence saved = alertSilenceDao.saveAndFlush(createActiveSilence("silence-null-times", null));
        List<AlertSilence> loadedCopies = new CopyOnWriteArrayList<>();
        CyclicBarrier cacheMissBarrier = new CyclicBarrier(2);
        AlertSilenceDao barrierDao = wrapWithCacheMissBarrier(alertSilenceDao, cacheMissBarrier, loadedCopies);
        AlarmSilenceReduce alarmSilenceReduce = new AlarmSilenceReduce(barrierDao, alertNoticeDispatch);
        GroupAlert alert = createGroupAlert();

        Future<Boolean> first = executor.submit(() -> alarmSilenceReduce.silenceAlarm(alert));
        Future<Boolean> second = executor.submit(() -> alarmSilenceReduce.silenceAlarm(alert));

        assertTrue(first.get(5, TimeUnit.SECONDS));
        assertTrue(second.get(5, TimeUnit.SECONDS));

        assertEquals(2, loadedCopies.size());
        assertNotSame(loadedCopies.get(0), loadedCopies.get(1));
        AlertSilence reloaded = alertSilenceDao.findById(saved.getId()).orElseThrow();
        assertEquals(2, reloaded.getTimes());
        verify(alertNoticeDispatch, never()).dispatchAlarm(alert);
    }

    private static AlertSilenceDao wrapWithCacheMissBarrier(
            AlertSilenceDao delegate,
            CyclicBarrier cacheMissBarrier,
            List<AlertSilence> loadedCopies) {
        return (AlertSilenceDao) Proxy.newProxyInstance(
                AlertSilenceDao.class.getClassLoader(),
                new Class<?>[] {AlertSilenceDao.class},
                (proxy, method, args) -> {
                    if ("findAlertSilencesByEnableTrue".equals(method.getName())) {
                        @SuppressWarnings("unchecked")
                        List<AlertSilence> loaded = (List<AlertSilence>) method.invoke(delegate, args);
                        loadedCopies.addAll(loaded);
                        cacheMissBarrier.await(5, TimeUnit.SECONDS);
                        return loaded;
                    }
                    return method.invoke(delegate, args);
                });
    }

    private static AlertSilence createActiveSilence(String name, Integer times) {
        LocalDateTime now = LocalDateTime.now();
        return AlertSilence.builder()
                .name(name)
                .enable(true)
                .matchAll(false)
                .type((byte) 0)
                .labels(Map.of("service", "web"))
                .periodStart(now.minusHours(1).atZone(ZoneId.systemDefault()))
                .periodEnd(now.plusHours(1).atZone(ZoneId.systemDefault()))
                .times(times)
                .build();
    }

    private static GroupAlert createGroupAlert() {
        Map<String, String> labels = Map.of("service", "web");
        return GroupAlert.builder()
                .status("firing")
                .groupLabels(labels)
                .commonLabels(labels)
                .build();
    }

    @SpringBootConfiguration(proxyBeanMethods = false)
    static class TestApplication {
    }
}
