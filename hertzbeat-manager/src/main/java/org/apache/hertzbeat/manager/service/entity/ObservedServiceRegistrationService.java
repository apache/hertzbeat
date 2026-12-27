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

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/** Read a bounded selection, then apply only the reviewed identities and monitor IDs. */
@Service
@RequiredArgsConstructor
public class ObservedServiceRegistrationService {
    private static final int BATCH_SIZE = 500;
    private final ObservedServiceCatalog catalog;
    private final ObservedServiceRegistry registry;
    private final ObservedMonitorRegistration monitors;
    private final TransactionTemplate transactions;

    /** Exact deployment identity shown in an observation. */
    public record ServiceKey(@NotBlank @Size(max = 128) String serviceName, @Size(max = 128) String serviceNamespace,
                             @Size(max = 128) String environment) {
        ObservedService identity(String workspace) {
            return new ObservedService(workspace, environment, serviceNamespace, serviceName);
        }

        ServiceKey canonical() {
            return new ServiceKey(text(serviceName), text(serviceNamespace), text(environment));
        }

        private static String text(String value) {
            return value == null || value.isBlank() ? null : value.trim();
        }
    }

    /** Filters and observation window chosen for this preview. */
    public record PreviewRequest(long start, long end, String search, String serviceName, String serviceNamespace,
                                 String environment, String serviceSelection) {
    }

    /** Existing workspace monitor offered for registration. */
    public record MonitorChoice(long id, String name) {
    }

    /** Reviewed catalog action and its eligible monitors. */
    public record Entry(ServiceKey service, String status, Long entityId, List<MonitorChoice> monitors, int monitorConflicts) {
    }

    /** A single row selected from the preview. */
    public record Selection(@NotNull @Valid ServiceKey service, Long entityId,
                            @NotNull List<@Positive @NotNull Long> monitorIds) {
    }

    /** Frozen selections from the reviewed time window. */
    public record ApplyRequest(long start, long end, @NotEmpty @Size(max = BATCH_SIZE) List<@Valid @NotNull Selection> selections) {
    }

    /** Outcome for an individual confirmed service. */
    public record Result(ServiceKey service, String status, Long entityId) {
    }

    public List<Entry> preview(PreviewRequest request) {
        Scope scope = catalog.scope(request.start(), request.end(), request.search(), request.environment(),
                request.serviceName(), request.serviceNamespace(), request.serviceSelection());
        var observed = catalog.read(scope, BATCH_SIZE + 1);
        if (observed.size() > BATCH_SIZE) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Narrow the service selection");
        }
        var services = observed.stream().map(row -> new ServiceKey(row.name(), row.namespace(), row.environment())).toList();
        var matches = registry.matches(scope.workspace(), services.stream().map(ServiceKey::serviceName).distinct().toList());
        var monitorChoices = monitors.candidates(scope.workspace(), services.stream().map(s -> s.identity(scope.workspace())).collect(Collectors.toSet()));
        return services.stream().map(service -> {
            var identity = service.identity(scope.workspace());
            var targets = matches.getOrDefault(identity.assignmentKey(), List.of());
            Long target = targets.size() == 1 ? targets.getFirst().getId() : null;
            var choices = monitorChoices.getOrDefault(identity, List.of());
            var pending = choices.stream().filter(c -> c.owners().isEmpty()).map(c -> new MonitorChoice(c.id(), c.name())).toList();
            int conflicts = (int) choices.stream().filter(c -> !c.compatible(target)).count();
            String status = targets.size() > 1 ? "conflict"
                    : matches.containsKey(identity.assignmentKey()) && targets.isEmpty() ? "ignored"
                    : target == null ? "new" : "registered";
            return new Entry(service, status, target, pending, conflicts);
        }).toList();
    }

    public List<Result> apply(ApplyRequest request) {
        Set<ServiceKey> distinct = request.selections().stream().map(Selection::service)
                .map(ServiceKey::canonical).collect(Collectors.toSet());
        if (distinct.size() != request.selections().size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Duplicate service selection");
        }
        List<Result> results = new ArrayList<>();
        for (var item : request.selections()) {
            ServiceKey service = item.service().canonical();
            try {
                var scope = catalog.serviceScope(request.start(), request.end(), item.service().serviceName(),
                        item.service().serviceNamespace(), item.service().environment());
                service = new ServiceKey(scope.exactName(), scope.exactNamespace(), scope.environment());
                if (catalog.read(scope, 1).isEmpty()) {
                    results.add(new Result(service, "missing", null));
                    continue;
                }
                var appliedService = service;
                results.add(transactions.execute(status -> {
                    catalog.lockRegistration();
                    var identity = appliedService.identity(scope.workspace());
                    var matches = registry.matches(scope.workspace(), List.of(appliedService.serviceName()));
                    var targets = matches.getOrDefault(identity.assignmentKey(), List.of());
                    boolean ignoredTarget = targets.isEmpty() && matches.containsKey(identity.assignmentKey());
                    if (ignoredTarget || targets.size() > 1 || item.entityId() != null
                            && (targets.isEmpty() || !item.entityId().equals(targets.getFirst().getId()))) {
                        throw new ResponseStatusException(HttpStatus.CONFLICT, "Service assignment changed");
                    }
                    long id = targets.isEmpty() ? catalog.register(identity) : targets.getFirst().getId();
                    monitors.bindConfirmed(identity, id, item.monitorIds());
                    return new Result(appliedService, targets.isEmpty() ? "created" : "registered", id);
                }));
            } catch (ResponseStatusException ex) {
                results.add(new Result(service, ex.getStatusCode().equals(HttpStatus.CONFLICT) ? "conflict" : "unavailable", null));
            } catch (RuntimeException ex) {
                results.add(new Result(service, "unavailable", null));
            }
        }
        return results;
    }
}
