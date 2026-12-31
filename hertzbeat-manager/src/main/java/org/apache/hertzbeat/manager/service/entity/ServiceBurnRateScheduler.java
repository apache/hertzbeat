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

import static org.apache.hertzbeat.common.constants.CommonConstants.ALERT_SEVERITY_CRITICAL;
import static org.apache.hertzbeat.common.constants.CommonConstants.ALERT_STATUS_ACKNOWLEDGED;
import static org.apache.hertzbeat.common.constants.CommonConstants.ALERT_STATUS_FIRING;
import static org.apache.hertzbeat.common.constants.CommonConstants.ALERT_STATUS_RESOLVED;
import static org.apache.hertzbeat.common.constants.CommonConstants.LABEL_ALERT_NAME;
import static org.apache.hertzbeat.common.constants.CommonConstants.LABEL_ALERT_SEVERITY;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.alert.dao.SingleAlertDao;
import org.apache.hertzbeat.alert.reduce.AlarmCommonReduce;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.common.runtime.ConditionalOnNormalBusinessRuntime;
import org.apache.hertzbeat.manager.dao.ServiceMapBindingDao;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Binding;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Check;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.Rate;
import org.apache.hertzbeat.manager.service.entity.ServiceBurnRate.State;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.boot.CommandLineRunner;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;

/** Periodically evaluates saved service alerts in their authenticated workspaces. */
@Component
@ConditionalOnNormalBusinessRuntime
@RequiredArgsConstructor
@Slf4j
public class ServiceBurnRateScheduler implements CommandLineRunner, DisposableBean {
    private static final int PAGE_SIZE = 32;
    private static final long CHECK_SECONDS = 60;
    private static final String ALERT_NAME = "Service SLO burn rate";

    private final ServiceMapBindingDao bindings;
    private final ServiceMapContextService context;
    private final SingleAlertDao alerts;
    private final AlarmCommonReduce reducer;
    private final Map<String, Long> submitted = new HashMap<>();
    private ScheduledExecutorService executor;

    @Override
    public synchronized void run(String... args) {
        if (executor == null) {
            executor = Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("service-slo-burn-rate").factory());
            executor.scheduleWithFixedDelay(this::tick, CHECK_SECONDS, CHECK_SECONDS, TimeUnit.SECONDS);
        }
    }

    @Override
    public synchronized void destroy() {
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
    }

    private void tick() {
        long end = System.currentTimeMillis();
        String after = "";
        try {
            while (!Thread.currentThread().isInterrupted()) {
                var page = bindings.findBurnRateBindingsAfter(after, PageRequest.of(0, PAGE_SIZE));
                for (var binding : page) {
                    if (Thread.currentThread().isInterrupted()) {
                        return;
                    }
                    try {
                        evaluate(binding, end);
                    } catch (RuntimeException failed) {
                        log.warn("Service objective burn rate evaluation failed", failed);
                    }
                }
                if (page.size() < PAGE_SIZE) {
                    return;
                }
                after = page.getLast().getServiceKey();
            }
        } catch (RuntimeException failed) {
            log.warn("Could not read configured service objectives", failed);
        }
    }

    void evaluate(ServiceMapBinding binding, long end) {
        var check = context.checkBurnRate(binding, end);
        if (check == null || check.evaluation().state() == State.NO_DATA || check.evaluation().state() == State.UNAVAILABLE) {
            return;
        }
        String key = binding.getServiceKey();
        if (bindings.findById(key).filter(current -> Objects.equals(current.getRevision(), binding.getRevision())).isEmpty()) {
            return;
        }
        var labels = labels(check.binding(), key);
        var previous = alerts.findByWorkspaceIdAndFingerprint(check.binding().workspace(), AlarmCommonReduce.durableFingerprint(labels));
        publishTransition(check, labels, previous, key);
    }

    private void publishTransition(Check check, Map<String, String> labels, SingleAlert previous, String key) {
        boolean active = previous != null && (ALERT_STATUS_FIRING.equals(previous.getStatus())
                || ALERT_STATUS_ACKNOWLEDGED.equals(previous.getStatus()));
        long end = check.evaluation().end();
        if (active) {
            submitted.remove(key);
        }
        if (check.evaluation().state() == State.FIRING) {
            if (!active) {
                long start = submitted.computeIfAbsent(key, ignored -> end);
                reducer.reduceAndSendAlarm(check.binding().workspace(), alert(check, labels, start, true));
            }
            return;
        }
        var start = active ? previous.getStartAt() : submitted.get(key);
        if (start != null) {
            reducer.reduceAndSendAlarm(check.binding().workspace(), alert(check, labels, start, false));
            submitted.remove(key);
        }
    }

    private SingleAlert alert(Check check, Map<String, String> labels, long start, boolean firing) {
        var source = check.binding();
        var evaluation = check.evaluation();
        var settings = source.configuration();
        Map<String, String> attributes = new HashMap<>();
        attributes.put("objective_window_days", Integer.toString(settings.targetDays()));
        attributes.put("long_window_minutes", Integer.toString(settings.longMinutes()));
        attributes.put("short_window_minutes", Integer.toString(settings.shortMinutes()));
        attributes.put("burn_rate_threshold", Double.toString(settings.threshold()));
        attributes.put("evaluation", evaluation.state().name());
        if (evaluation.longRate() != null) {
            attributes.put("long_burn_rate", formatRate(evaluation.longRate()));
        }
        if (evaluation.shortRate() != null) {
            attributes.put("short_burn_rate", formatRate(evaluation.shortRate()));
        }
        return SingleAlert.builder().labels(labels).annotations(attributes).content(ALERT_NAME + " · " + source.serviceName())
                .triggerTimes(1).startAt(start).activeAt(evaluation.end())
                .status(firing ? ALERT_STATUS_FIRING : ALERT_STATUS_RESOLVED)
                .endAt(firing ? null : evaluation.end())
                .build();
    }

    private Map<String, String> labels(Binding source, String key) {
        Map<String, String> labels = new HashMap<>();
        labels.put(LABEL_ALERT_NAME, ALERT_NAME);
        labels.put(LABEL_ALERT_SEVERITY, ALERT_SEVERITY_CRITICAL);
        labels.put("slo_service", key);
        labels.put("service.name", source.serviceName());
        if (source.namespace() != null) {
            labels.put("service.namespace", source.namespace());
        }
        if (source.environment() != null) {
            labels.put("deployment.environment.name", source.environment());
        }
        return labels;
    }

    private String formatRate(Rate rate) {
        return rate.minimum() == rate.maximum() ? Double.toString(rate.minimum()) : rate.minimum() + " – " + rate.maximum();
    }
}
