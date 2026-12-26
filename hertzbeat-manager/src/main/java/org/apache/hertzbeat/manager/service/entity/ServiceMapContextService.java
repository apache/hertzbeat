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

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.dto.entity.EntityStatusInfo;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao;
import org.apache.hertzbeat.manager.dao.ServiceMapBindingDao;
import org.apache.hertzbeat.manager.dao.StatusPageComponentDao;
import org.apache.hertzbeat.manager.dao.StatusPageIncidentDao;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceContext;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceInsights;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceLogInsights;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceMetricObjective;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceMetricObjective.Measurement;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceMetricObjective.Slice;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceVersionComparison.Comparison;
import org.apache.hertzbeat.warehouse.repository.ServiceMetricSelector;
import org.apache.hertzbeat.warehouse.repository.ServiceObjectiveUptime;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;

/** Joins telemetry with explicitly owned management records only when a service is inspected. */
@Service
@RequiredArgsConstructor
public class ServiceMapContextService {
    private static final Set<Integer> WINDOWS = Set.of(1, 7, 30, 90);
    private static final Evidence EMPTY_EVIDENCE = new Evidence(null, null, null);
    private final ObservedServiceCatalog catalog;
    private final ObjectProvider<GreptimeServiceContext> telemetry;
    private final ObjectProvider<GreptimeServiceMetricObjective> metrics;
    private final ServiceMonitorObjective monitorObjective;
    private final ServiceMapBindingDao bindings;
    private final StatusPageComponentDao components;
    private final StatusPageIncidentDao incidents;
    private final EntityListReadModelService summaries;
    private final EntityMonitorBindDao monitorBindings;

    /** Explicit operator choices. Basis points preserve the target without floating-point rounding. */
    public record Settings(Long revision, Integer targetBasisPoints, Integer windowDays, Long componentId,
                           @JsonInclude(JsonInclude.Include.NON_NULL) Objective objective,
                           @JsonInclude(JsonInclude.Include.NON_NULL) List<Target> additionalTargets,
                           @JsonInclude(JsonInclude.Include.NON_NULL) ServiceBurnRate.Configuration burnRate) {
        public Settings(Long revision, Integer targetBasisPoints, Integer windowDays, Long componentId) {
            this(revision, targetBasisPoints, windowDays, componentId, null, null, null);
        }
    }

    /** A separate target percentage for a supported rolling window. */
    public record Target(Integer windowDays, Integer targetBasisPoints) {
        private boolean valid() {
            return windowDays != null && WINDOWS.contains(windowDays) && targetBasisPoints != null
                    && targetBasisPoints >= 1 && targetBasisPoints <= 10_000;
        }
    }

    /** Native inputs selectable from the service settings. */
    public enum ObjectiveMode {
        REQUESTS, METRIC, MONITOR, TIME_SLICE
    }

    /** One measurement source supplies evidence for each configured target. */
    public record Evidence(GreptimeServiceContext.Requests objectiveRequests,
                           Measurement objectiveMetrics, ServiceObjectiveUptime objectiveUptime) {
    }

    /** Measurement for a secondary window through the same selected investigation end. */
    public record TargetEvidence(Target target, Evidence evidence) {
    }

    /** Source-specific measurement settings, stored with the same revision as the target. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Objective(ObjectiveMode mode, ServiceMetricSelector good, ServiceMetricSelector bad,
                            List<String> monitorIds, Slice slice) {
        private boolean valid() {
            if (mode == null) {
                return false;
            }
            return switch (mode) {
                case REQUESTS -> good == null && bad == null && monitorIds == null && slice == null;
                case METRIC -> good != null && good.valid() && bad != null && bad.valid() && monitorIds == null && slice == null;
                case MONITOR -> good == null && bad == null && ServiceMonitorObjective.validIds(monitorIds) && slice == null;
                case TIME_SLICE -> good == null && bad == null && monitorIds == null && slice != null && slice.valid();
            };
        }
    }

    /** Evidence returned for the selected identity and window. */
    public record Context(Settings settings, String componentName, List<StatusPageIncidentDao.MapIncident> incidents,
                          EntityStatusInfo monitoring, List<GreptimeServiceContext.Version> versions,
                          List<GreptimeServiceContext.Failure> failures, List<GreptimeServiceContext.Deployment> deployments,
                          GreptimeServiceContext.Requests objectiveRequests, Measurement objectiveMetrics,
                          ServiceObjectiveUptime objectiveUptime,
                          @JsonInclude(JsonInclude.Include.NON_EMPTY) List<TargetEvidence> additionalObjectives,
                          @JsonInclude(JsonInclude.Include.NON_NULL) ServiceBurnRate.Evaluation burnRate,
                          List<EntityMonitorBindDao.MonitorLink> monitors, boolean moreMonitors) {
    }

    public Context inspect(long start, long end, String name, String namespace, String environment) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        var settings = settings(bindings.findById(key(scope)).orElse(null));
        var entity = catalog.registered(scope);
        var status = entity == null ? null : summaries.summarizeEntities(List.of(entity), scope.workspace()).getFirst().getStatus();
        var monitors = entity == null ? List.<EntityMonitorBindDao.MonitorLink>of()
                : monitorBindings.monitorLinks(scope.workspace(), entity.getId(), PageRequest.of(0, 7));
        var component = settings.componentId() == null ? null : components.findById(settings.componentId()).orElse(null);
        var linked = component == null ? List.<StatusPageIncidentDao.MapIncident>of()
                : incidents.overlappingComponent(component.getId(), start, end, StatusPageIncidentDao.asOf(end), PageRequest.of(0, 6));
        var source = telemetry.getIfAvailable();
        if (source == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            var primary = settings.windowDays() == null ? EMPTY_EVIDENCE
                    : evidence(source, scope, entity, settings.objective(), settings.windowDays());
            var additional = settings.additionalTargets() == null ? List.<TargetEvidence>of() : settings.additionalTargets().stream()
                    .map(target -> additionalEvidence(source, scope, entity, settings.objective(), target)).toList();
            return new Context(settings, component == null ? null : component.getName(), linked, status, source.versions(scope),
                    source.failures(scope), source.deployments(scope), primary.objectiveRequests(),
                    primary.objectiveMetrics(), primary.objectiveUptime(), additional,
                    settings.burnRate() == null ? null : evaluateBurnRate(scope, entity, settings),
                    monitors.stream().limit(6).toList(), monitors.size() > 6);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service evidence unavailable", ex);
        }
    }

    public Settings save(long start, long end, String name, String namespace, String environment, Settings proposed) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (proposed == null || (proposed.targetBasisPoints() == null) != (proposed.windowDays() == null)
                || proposed.targetBasisPoints() != null && !new Target(proposed.windowDays(), proposed.targetBasisPoints()).valid()
                || !validAdditionalTargets(proposed.windowDays(), proposed.additionalTargets())
                || proposed.componentId() != null && !components.existsById(proposed.componentId())
                || proposed.objective() != null && (!proposed.objective().valid()
                || proposed.objective().mode() != ObjectiveMode.REQUESTS && proposed.targetBasisPoints() == null)) {
            throw new ObservabilityQueryRequestException();
        }
        var key = key(scope);
        var current = bindings.findById(key).orElseGet(ServiceMapBinding::new);
        if (!Objects.equals(current.getRevision(), proposed.revision())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Service settings changed");
        }
        if (proposed.objective() != null && proposed.objective().mode() == ObjectiveMode.MONITOR) {
            monitorObjective.validate(scope, catalog.registered(scope), proposed.objective().monitorIds());
        }
        if (current.getServiceKey() == null) {
            if (catalog.list(start, end, null, environment, name, namespace, "name", "asc", 0, 10, null).content().isEmpty()) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Service has no observations");
            }
            current.setServiceKey(key);
        }
        current.setTargetBasisPoints(proposed.targetBasisPoints());
        var additional = targetsForWrite(proposed, current);
        var burnRate = burnRateForWrite(scope, proposed, current, additional);
        current.setWindowDays(proposed.windowDays());
        current.setComponentId(proposed.componentId());
        current.setObjectiveTargetsJson(additional == null || additional.isEmpty() ? null : settingsJson(additional));
        current.setBurnRateJson(burnRate == null ? null : settingsJson(burnRate));
        if (proposed.targetBasisPoints() == null) {
            current.setObjectiveJson(null);
        } else if (proposed.objective() != null) {
            current.setObjectiveJson(proposed.objective().mode() == ObjectiveMode.REQUESTS ? null : settingsJson(proposed.objective()));
        }
        try {
            return settings(bindings.saveAndFlush(current));
        } catch (OptimisticLockingFailureException | DataIntegrityViolationException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Service settings changed", ex);
        }
    }

    public List<EntityMonitorBindDao.MonitorLink> objectiveMonitors(long start, long end, String name, String namespace,
                                                                   String environment, String search) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (search != null && (search.length() > 128 || search.chars().anyMatch(Character::isISOControl))) {
            throw new ObservabilityQueryRequestException();
        }
        return monitorObjective.options(scope, catalog.registered(scope), search == null || search.isBlank() ? null : search.strip());
    }

    public Comparison compare(long start, long end, String name, String namespace, String environment,
                              String baseline, String comparison) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (!validVersion(baseline) || !validVersion(comparison) || baseline.equals(comparison)) {
            throw new ObservabilityQueryRequestException();
        }
        var source = telemetry.getIfAvailable();
        if (source == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return source.compare(scope, baseline, comparison);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service version comparison unavailable", ex);
        }
    }

    private boolean validVersion(String value) {
        return value != null && !value.isBlank() && value.length() <= 128 && value.chars().noneMatch(Character::isISOControl);
    }

    public GreptimeServiceInsights.Result insights(long start, long end, String name, String namespace, String environment) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        var source = telemetry.getIfAvailable();
        if (source == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service insights unavailable");
        }
        try {
            return source.insights(scope);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service insights unavailable", ex);
        }
    }

    public GreptimeServiceLogInsights.Result logInsights(long start, long end, String name, String namespace, String environment) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        var source = telemetry.getIfAvailable();
        if (source == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service log insights unavailable");
        }
        try {
            return source.logInsights(scope);
        } catch (RuntimeException failure) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service log insights unavailable", failure);
        }
    }

    private Settings settings(ServiceMapBinding record) {
        if (record == null) {
            return new Settings(null, null, null, null);
        }
        Objective objective = JsonUtil.fromJson(record.getObjectiveJson(), Objective.class);
        if (record.getObjectiveJson() != null && (objective == null || !objective.valid() || record.getWindowDays() == null)) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service objective settings unavailable");
        }
        var burnRate = storedBurnRate(record);
        return new Settings(record.getRevision(), record.getTargetBasisPoints(), record.getWindowDays(), record.getComponentId(),
                objective, storedTargets(record), burnRate == null ? null : burnRate.configuration());
    }

    private String settingsJson(Object value) {
        String json = JsonUtil.toJson(value);
        if (json == null) {
            throw new IllegalStateException("Service objective settings could not be stored");
        }
        return json;
    }

    private boolean validAdditionalTargets(Integer primaryWindow, List<Target> targets) {
        if (targets == null || targets.isEmpty()) {
            return true;
        }
        if (primaryWindow == null || targets.size() >= WINDOWS.size()) {
            return false;
        }
        var windows = new HashSet<Integer>();
        windows.add(primaryWindow);
        for (Target target : targets) {
            if (target == null || !target.valid() || !windows.add(target.windowDays())) {
                return false;
            }
        }
        return true;
    }

    private List<Target> storedTargets(ServiceMapBinding binding) {
        if (binding.getObjectiveTargetsJson() == null) {
            return null;
        }
        var targets = JsonUtil.fromJson(binding.getObjectiveTargetsJson(), new TypeReference<List<Target>>() { });
        if (targets == null || !validAdditionalTargets(binding.getWindowDays(), targets)) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service objective targets unavailable");
        }
        return targets;
    }

    private List<Target> targetsForWrite(Settings proposed, ServiceMapBinding current) {
        if (proposed.windowDays() == null || proposed.additionalTargets() != null) {
            return proposed.additionalTargets();
        }
        var previous = storedTargets(current);
        return previous == null ? null : previous.stream().filter(target -> !target.windowDays().equals(proposed.windowDays())).toList();
    }

    private ServiceBurnRate.Binding storedBurnRate(ServiceMapBinding record) {
        if (record.getBurnRateJson() == null) {
            return null;
        }
        var burnRate = JsonUtil.fromJson(record.getBurnRateJson(), ServiceBurnRate.Binding.class);
        if (burnRate == null || burnRate.configuration() == null || burnRate.workspace() == null
                || burnRate.serviceName() == null || !record.getServiceKey().equals(burnRate.serviceKey())) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service burn rate settings unavailable");
        }
        return burnRate;
    }

    private ServiceBurnRate.Binding burnRateForWrite(Scope scope, Settings proposed, ServiceMapBinding current, List<Target> additional) {
        var previous = storedBurnRate(current);
        var configuration = proposed.burnRate();
        if (configuration == null && previous == null) {
            return null;
        }
        if (configuration == null) {
            configuration = previous.configuration();
            if (!configuration.validFor(burnTarget(proposed, additional, configuration.targetDays()))) {
                configuration = configuration.disabled();
            }
        } else if (!WINDOWS.contains(configuration.targetDays()) || !configuration.validWindows()
                || configuration.enabled() && !configuration.validFor(burnTarget(proposed, additional, configuration.targetDays()))) {
            throw new ObservabilityQueryRequestException();
        }
        return new ServiceBurnRate.Binding(scope, configuration);
    }

    private Integer burnTarget(Settings settings, List<Target> additional, int days) {
        if (Objects.equals(settings.windowDays(), days)) {
            return settings.targetBasisPoints();
        }
        return additional == null ? null : additional.stream().filter(target -> target.windowDays() == days)
                .map(Target::targetBasisPoints).findFirst().orElse(null);
    }

    ServiceBurnRate.Check checkBurnRate(ServiceMapBinding record, long end) {
        var binding = storedBurnRate(record);
        if (binding == null) {
            return null;
        }
        Scope scope = binding.scope(end);
        var settings = settings(record);
        var entity = settings.objective() != null && settings.objective().mode() == ObjectiveMode.MONITOR
                ? catalog.registered(scope) : null;
        return new ServiceBurnRate.Check(binding, evaluateBurnRate(scope, entity, settings));
    }

    private ServiceBurnRate.Evaluation evaluateBurnRate(Scope scope, ObserveEntity entity, Settings settings) {
        var configuration = settings.burnRate();
        if (!configuration.enabled()) {
            return ServiceBurnRate.Evaluation.empty(scope.end(), ServiceBurnRate.State.DISABLED);
        }
        Integer target = burnTarget(settings, settings.additionalTargets(), configuration.targetDays());
        var source = telemetry.getIfAvailable();
        if (source == null || !configuration.validFor(target)) {
            return ServiceBurnRate.Evaluation.empty(scope.end(), ServiceBurnRate.State.UNAVAILABLE);
        }
        return ServiceBurnRate.evaluate(configuration, target, scope.end(),
                burnWindow(source, scope, entity, settings.objective(), configuration.longMinutes()),
                burnWindow(source, scope, entity, settings.objective(), configuration.shortMinutes()));
    }

    private Evidence burnWindow(GreptimeServiceContext source, Scope scope, ObserveEntity entity, Objective objective, int minutes) {
        try {
            return measureEvidence(source, rollingScope(scope, Duration.ofMinutes(minutes)), entity, objective);
        } catch (RuntimeException unavailable) {
            return EMPTY_EVIDENCE;
        }
    }

    private Evidence evidence(GreptimeServiceContext source, Scope scope, ObserveEntity entity,
                              Objective definition, int days) {
        return measureEvidence(source, rollingScope(scope, Duration.ofDays(days)), entity, definition);
    }

    private Scope rollingScope(Scope scope, Duration window) {
        return new Scope(scope.workspace(), Math.max(0, scope.end() - window.toMillis()), scope.end(),
                null, scope.environment(), scope.exactName(), scope.exactNamespace());
    }

    private Evidence measureEvidence(GreptimeServiceContext source, Scope rolling, ObserveEntity entity, Objective definition) {
        var mode = definition == null ? ObjectiveMode.REQUESTS : definition.mode();
        return switch (mode) {
            case REQUESTS -> new Evidence(source.requests(rolling), null, null);
            case METRIC -> new Evidence(null, measure(rolling, definition), null);
            case MONITOR -> new Evidence(null, null, monitorObjective.measure(rolling, entity, definition.monitorIds()));
            case TIME_SLICE -> new Evidence(null, null, measureSlices(rolling, definition.slice()));
        };
    }

    private TargetEvidence additionalEvidence(GreptimeServiceContext source, Scope scope,
                                               ObserveEntity entity, Objective definition, Target target) {
        try {
            return new TargetEvidence(target, evidence(source, scope, entity, definition, target.windowDays()));
        } catch (RuntimeException unavailable) {
            return new TargetEvidence(target, EMPTY_EVIDENCE);
        }
    }

    private Measurement measure(Scope rolling, Objective objective) {
        var source = metrics.getIfAvailable();
        return source == null ? Measurement.unavailable(rolling) : source.measure(rolling, objective.good(), objective.bad());
    }

    private ServiceObjectiveUptime measureSlices(Scope rolling, Slice slice) {
        var source = metrics.getIfAvailable();
        return source == null ? ServiceObjectiveUptime.unavailable(rolling.start(), rolling.end()) : source.measureSlices(rolling, slice);
    }

    private String key(Scope scope) {
        return new ObservedService(scope.workspace(), scope.environment(), scope.exactNamespace(), scope.exactName()).nodeId();
    }
}
