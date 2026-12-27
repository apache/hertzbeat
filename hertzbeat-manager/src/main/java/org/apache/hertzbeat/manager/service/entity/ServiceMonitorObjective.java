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

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao.MonitorLink;
import org.apache.hertzbeat.manager.service.AppService;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.repository.GreptimeMonitorUptime;
import org.apache.hertzbeat.warehouse.repository.GreptimeMonitorUptime.Check;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.repository.ServiceObjectiveUptime;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/** Resolves native uptime inputs only from monitors bound to the exact authorized service. */
@Service
@RequiredArgsConstructor
class ServiceMonitorObjective {

    private static final int MAX_MONITORS = 20;
    private final EntityMonitorBindDao bindings;
    private final AppService apps;
    private final ObjectProvider<GreptimeMonitorUptime> warehouse;

    List<MonitorLink> options(Scope scope, ObserveEntity entity, String search) {
        return entity == null ? List.of() : bindings.objectiveMonitorLinks(
                scope.workspace(), entity.getId(), search, PageRequest.of(0, 100));
    }

    void validate(Scope scope, ObserveEntity entity, List<String> monitorIds) {
        checks(scope, entity, monitorIds);
    }

    ServiceObjectiveUptime measure(Scope scope, ObserveEntity entity, List<String> monitorIds) {
        try {
            var source = warehouse.getIfAvailable();
            if (source != null) {
                return source.measure(scope.start(), scope.end(), checks(scope, entity, monitorIds));
            }
        } catch (ObservabilityQueryRequestException unavailable) {
            // A saved monitor can be unbound, removed or reconfigured before a later read.
        }
        return ServiceObjectiveUptime.unavailable(scope.start(), scope.end());
    }

    static boolean validIds(List<String> requested) {
        if (requested == null || requested.isEmpty() || requested.size() > MAX_MONITORS) {
            return false;
        }
        try {
            parseIds(requested);
            return true;
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private List<Check> checks(Scope scope, ObserveEntity entity, List<String> requested) {
        if (entity == null || !validIds(requested)) {
            throw new ObservabilityQueryRequestException();
        }
        Set<Long> ids = parseIds(requested);
        var owned = bindings.objectiveMonitors(scope.workspace(), entity.getId(), ids);
        if (owned.size() != ids.size()) {
            throw new ObservabilityQueryRequestException();
        }
        return owned.stream().flatMap(monitor -> checks(monitor).stream()).toList();
    }

    private List<Check> checks(Monitor monitor) {
        String app = !StringUtils.hasText(monitor.getScrape()) || CommonConstants.SCRAPE_STATIC.equals(monitor.getScrape())
                ? monitor.getApp() : monitor.getScrape();
        var definition = apps.getAppDefineOption(app).orElseThrow(ObservabilityQueryRequestException::new);
        var checks = definition.getMetrics().stream().filter(metric -> metric.getPriority() == 0)
                .map(metric -> new Check(monitor.getId(), metric.getName(),
                        Math.multiplyExact(metric.getInterval() > 0 ? metric.getInterval() : monitor.getIntervals(), 1000)))
                .distinct().toList();
        if (checks.isEmpty()) {
            throw new ObservabilityQueryRequestException();
        }
        return checks;
    }

    private static Set<Long> parseIds(List<String> requested) {
        Set<Long> ids = new HashSet<>();
        for (String value : requested) {
            long id = Long.parseLong(value);
            if (id <= 0 || !Long.toString(id).equals(value) || !ids.add(id)) {
                throw new IllegalArgumentException("Invalid monitor identity");
            }
        }
        return ids;
    }
}
