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

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.manager.EntityMonitorBind;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

/** Only explicit OTel resource labels qualify a monitor for one-click registration. */
@Service
@RequiredArgsConstructor
class ObservedMonitorRegistration {
    private final MonitorDao monitors;
    private final EntityMonitorBindDao binds;

    record Candidate(long id, String name, List<Long> owners) {
        boolean compatible(Long target) {
            return owners.isEmpty() || owners.stream().allMatch(id -> id.equals(target));
        }
    }

    Map<ObservedService, List<Candidate>> candidates(String workspace, Set<ObservedService> selected) {
        Map<ObservedService, List<Candidate>> result = new HashMap<>();
        var limit = PageRequest.of(0, 200);
        long after = 0;
        while (!selected.isEmpty()) {
            var page = monitors.findByWorkspaceIdAndIdGreaterThanOrderByIdAsc(workspace, after, limit);
            if (page.isEmpty()) {
                break;
            }
            var matching = page.stream().filter(monitor -> {
                var identity = identity(monitor);
                return identity != null && selected.contains(identity);
            }).toList();
            var owners = owners(matching);
            for (var monitor : matching) {
                result.computeIfAbsent(identity(monitor), unused -> new ArrayList<>())
                        .add(new Candidate(monitor.getId(), monitor.getName(), owners.getOrDefault(monitor.getId(), List.of())));
            }
            if (page.size() < limit.getPageSize()) {
                break;
            }
            after = page.getLast().getId();
        }
        return result;
    }

    private Map<Long, List<Long>> owners(List<Monitor> matching) {
        if (matching.isEmpty()) {
            return Map.of();
        }
        return binds.findAllByMonitorIdInOrderByMonitorIdAscIdAsc(matching.stream().map(Monitor::getId).toList()).stream()
                .collect(Collectors.groupingBy(EntityMonitorBind::getMonitorId,
                        Collectors.mapping(EntityMonitorBind::getEntityId, Collectors.toList())));
    }

    void bindConfirmed(ObservedService service, long target, List<Long> ids) {
        if (ids.isEmpty()) {
            return;
        }
        var matches = monitors.findMonitorsByIdIn(Set.copyOf(ids));
        var owners = owners(matches);
        if (matches.size() != ids.size() || matches.stream().anyMatch(m -> !service.equals(identity(m))
                || owners.getOrDefault(m.getId(), List.of()).stream().anyMatch(owner -> !Objects.equals(owner, target)))) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.CONFLICT, "Monitor selection changed");
        }
        for (var monitor : matches) {
            if (owners.getOrDefault(monitor.getId(), List.of()).isEmpty()) {
                binds.save(EntityMonitorBind.builder().entityId(target).monitorId(monitor.getId())
                        .bindType("manual").bindSource("monitor_identity").status("active").score(100).build());
            }
        }
    }

    static boolean hasExplicitServiceName(Monitor monitor) {
        return (monitor.getLabels() != null && clean(monitor.getLabels().get("service.name")) != null)
                || (monitor.getAnnotations() != null && clean(monitor.getAnnotations().get("service.name")) != null);
    }

    static ObservedService identity(Monitor monitor) {
        var labels = Objects.requireNonNullElse(monitor.getLabels(), Map.<String, String>of());
        var notes = Objects.requireNonNullElse(monitor.getAnnotations(), Map.<String, String>of());
        for (String key : List.of("service.name", "service.namespace", "deployment.environment.name")) {
            if (labels.containsKey(key) && notes.containsKey(key) && !Objects.equals(labels.get(key), notes.get(key))) {
                return null;
            }
        }
        String name = labels.getOrDefault("service.name", notes.get("service.name"));
        if (name == null || name.isBlank()) {
            return null;
        }
        return new ObservedService(monitor.getWorkspaceId(),
                clean(labels.getOrDefault("deployment.environment.name", notes.get("deployment.environment.name"))),
                clean(labels.getOrDefault("service.namespace", notes.get("service.namespace"))), name);
    }

    private static String clean(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
