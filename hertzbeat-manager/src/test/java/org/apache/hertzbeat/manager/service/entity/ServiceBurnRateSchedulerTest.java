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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.Optional;
import org.apache.hertzbeat.alert.dao.SingleAlertDao;
import org.apache.hertzbeat.alert.reduce.AlarmCommonReduce;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.manager.dao.ServiceMapBindingDao;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Binding;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Check;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Configuration;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Evaluation;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.State;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class ServiceBurnRateSchedulerTest {

    private static final long NOW = 2_000_000_000L;
    private final Binding scope = new Binding("tenant-a", "prod", "shop", "checkout", new Configuration(true, 30, 60, 5, 6));
    private final ServiceMapBinding configuration = new ServiceMapBinding();
    @Mock
    private ServiceMapBindingDao bindings;
    @Mock
    private ServiceMapContextService context;
    @Mock
    private SingleAlertDao alerts;
    @Mock
    private AlarmCommonReduce reducer;
    private ServiceBurnRateScheduler scheduler;

    @BeforeEach
    void setUp() {
        configuration.setServiceKey(scope.serviceKey());
        configuration.setRevision(1L);
        scheduler = new ServiceBurnRateScheduler(bindings, context, alerts, reducer);
    }

    @Test
    void publishesScopedFiringAndRecovery() {
        when(bindings.findById(scope.serviceKey())).thenReturn(Optional.of(configuration));
        when(context.checkBurnRate(configuration, NOW)).thenReturn(check(State.FIRING));
        when(context.checkBurnRate(configuration, NOW + 60_000))
                .thenReturn(new Check(scope, Evaluation.empty(NOW + 60_000, State.OK)));
        scheduler.evaluate(configuration, NOW);
        scheduler.evaluate(configuration, NOW + 60_000);
        var received = ArgumentCaptor.forClass(SingleAlert.class);
        verify(reducer, times(2)).reduceAndSendAlarm(eq("tenant-a"), received.capture());
        var events = received.getAllValues();
        assertEquals("firing", events.get(0).getStatus());
        assertEquals("resolved", events.get(1).getStatus());
        assertEquals(events.get(0).getLabels(), events.get(1).getLabels());
        assertEquals("checkout", events.get(0).getLabels().get("service.name"));
        assertEquals("shop", events.get(0).getLabels().get("service.namespace"));
        assertEquals("prod", events.get(0).getLabels().get("deployment.environment.name"));
        assertEquals(NOW, events.get(1).getStartAt());
        assertEquals(NOW + 60_000, events.get(1).getEndAt());
    }

    @Test
    void doesNotResendAnExistingFiring() {
        when(bindings.findById(scope.serviceKey())).thenReturn(Optional.of(configuration));
        when(context.checkBurnRate(configuration, NOW)).thenReturn(check(State.FIRING));
        when(alerts.findByWorkspaceIdAndFingerprint(eq("tenant-a"), anyString()))
                .thenReturn(SingleAlert.builder().status("firing").startAt(NOW - 60_000).build());
        scheduler.evaluate(configuration, NOW);
        verifyNoInteractions(reducer);
    }

    @Test
    void leavesAnActiveAlertAloneWhenDataIsMissing() {
        when(context.checkBurnRate(configuration, NOW)).thenReturn(check(State.NO_DATA));
        scheduler.evaluate(configuration, NOW);
        verifyNoInteractions(reducer, alerts);
    }

    @Test
    void discardsAnEvaluationWhenSettingsChangedDuringTheRead() {
        var updated = new ServiceMapBinding();
        updated.setRevision(2L);
        when(bindings.findById(scope.serviceKey())).thenReturn(Optional.of(updated));
        when(context.checkBurnRate(configuration, NOW)).thenReturn(check(State.FIRING));
        scheduler.evaluate(configuration, NOW);
        verifyNoInteractions(reducer, alerts);
    }

    private Check check(State state) {
        return new Check(scope, Evaluation.empty(NOW, state));
    }
}
