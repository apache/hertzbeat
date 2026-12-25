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

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceDependencyDecisionDao;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.server.ResponseStatusException;

/** Workspace-bound corrections for the observed service dependency map. */
@Service
public class ServiceDependencyDecisionService {

    private static final Set<String> MODES = Set.of("ignore", "retarget", "declare", "restore");

    private final ObserveEntityDao entities;
    private final EntityIdentityQueryService identities;
    private final ObservedServiceRegistry registry;
    private final ServiceDependencyDecisionDao decisions;
    private final TraceCallTopologyQueryService traceTopology;

    public ServiceDependencyDecisionService(ObserveEntityDao entities,
                                            EntityIdentityQueryService identities,
                                            ObservedServiceRegistry registry,
                                            ServiceDependencyDecisionDao decisions,
                                            TraceCallTopologyQueryService traceTopology) {
        this.entities = entities;
        this.identities = identities;
        this.registry = registry;
        this.decisions = decisions;
        this.traceTopology = traceTopology;
    }

    /** Decision row shown to the operator. */
    public record Decision(Long id, String mode, String peerName, Long targetEntityId,
                           String targetName, String edgeId, Long revision) {

        public Decision(Long id, String mode, String peerName, Long targetEntityId,
                        String targetName, Long revision) {
            this(id, mode, peerName, targetEntityId, targetName, null, revision);
        }
    }

    /** A reviewed dependency correction request. */
    public record Change(Long start, Long end,
                         @NotBlank @Size(max = 128) String serviceName,
                         @Size(max = 128) String serviceNamespace,
                         @Size(max = 128) String environment,
                         @Size(max = 512) String edgeId,
                         Long sourceEntityId, Long targetEntityId,
                         @NotBlank String mode,
                         @PositiveOrZero Long revision,
                         @Positive Long id) {

        public Change(Long start, Long end, String serviceName, String serviceNamespace,
                      String environment, String edgeId, Long sourceEntityId, Long targetEntityId,
                      String mode, Long revision) {
            this(start, end, serviceName, serviceNamespace, environment, edgeId, sourceEntityId,
                    targetEntityId, mode, revision, null);
        }
    }

    @Transactional(readOnly = true)
    public List<Decision> read(String serviceName, String serviceNamespace, String environment) {
        String workspace = workspace();
        String sourceName = requiredText(serviceName, "serviceName");
        String sourceNamespace = optionalText(serviceNamespace);
        String sourceEnvironment = optionalText(environment);
        return decisions.findByWorkspaceIdAndSourceServiceNameOrderByIdAsc(workspace, sourceName).stream()
                .filter(decision -> Objects.equals(sourceNamespace, decision.getSourceServiceNamespace()))
                .filter(decision -> Objects.equals(sourceEnvironment, decision.getSourceEnvironment()))
                .map(this::view)
                .toList();
    }

    @Transactional
    public Decision change(Change request) {
        if (request == null) {
            throw badRequest("Dependency decision is required");
        }
        String workspace = workspace();
        String mode = requiredText(request.mode(), "mode");
        if (!MODES.contains(mode)) {
            throw badRequest("Invalid dependency decision mode");
        }
        if ("restore".equals(mode)) {
            return restore(workspace, request);
        }

        ObservedService source = observed(request);
        return switch (mode) {
            case "ignore", "retarget" -> changeEdgeDecision(workspace, source, request);
            case "declare" -> declare(workspace, source, request);
            default -> throw badRequest("Invalid dependency decision mode");
        };
    }

    private Decision changeEdgeDecision(String workspace, ObservedService source, Change request) {
        if (request.start() == null || request.end() == null || request.end() <= request.start()
                || request.start() < 0
                || request.end() - request.start() > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS) {
            throw badRequest("A valid dependency decision window is required");
        }
        ObserveEntity sourceEntity = requireRegisteredSource(workspace, source, request.sourceEntityId());
        String edgeId = optionalEdgeId(request.edgeId());
        if (edgeId == null) {
            throw badRequest("edgeId is required");
        }
        TraceCallTopologyReadModel evidence = traceTopology.dependenciesEvidence(
                workspace, source.environment(), request.start(), request.end(),
                new ServiceGraphFocus(source.name(), source.namespace(), "downstream", 1), true);
        TraceCallTopologyEdgeInfo edge = evidence.edges().stream()
                .filter(candidate -> edgeId.equals(candidate.id()))
                .filter(candidate -> sourceMatches(source, candidate.sourceService()))
                .findFirst()
                .orElse(null);
        if (edge == null) {
            if (evidence.partial()) {
                throw conflict("Dependency evidence is incomplete for this window");
            }
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "Dependency edge was not observed in this window");
        }
        if (edge.targetEntityId() != null
                || edge.targetService() == null
                || !StringUtils.hasText(edge.targetService().peerTechnology())) {
            throw badRequest("Only caller-inferred peer edges can be corrected");
        }
        if (edge.sourceEntityId() != null
                && !Objects.equals(sourceEntity.getId(), edge.sourceEntityId())) {
            throw badRequest("Source entity does not match the observed deployment");
        }

        CatalogTarget target = null;
        if ("retarget".equals(request.mode())) {
            if (request.targetEntityId() == null) {
                throw badRequest("Choose a registered target service");
            }
            target = requireRegisteredTarget(workspace, sourceEntity.getId(), request.targetEntityId());
        } else if (request.targetEntityId() != null) {
            throw badRequest("Ignore does not accept a target entity");
        }

        String key = ServiceDependencyDecision.edgeDecisionKey(
                workspace, source.name(), source.namespace(), source.environment(), edgeId);
        var current = decisions.findByDecisionKeyAndWorkspaceId(key, workspace).orElse(null);
        Long targetEntityId = target == null ? null : target.entity().getId();
        if (current != null
                && edgeDecisionMatches(current, source, sourceEntity, edge, request, target)) {
            return view(current);
        }
        requireRevision(current, request.revision());
        var next = current == null ? new ServiceDependencyDecision() : current;
        next.setDecisionKey(key);
        next.setWorkspaceId(workspace);
        next.setSourceServiceName(source.name());
        next.setSourceServiceNamespace(source.namespace());
        next.setSourceEnvironment(source.environment());
        next.setSourceEntityId(sourceEntity.getId());
        next.setStartTime(request.start());
        next.setEndTime(request.end());
        next.setEdgeId(edge.id());
        next.setOriginalPeerName(edge.targetService().name());
        next.setOriginalPeerNamespace(edge.targetService().namespace());
        next.setOriginalPeerEnvironment(edge.targetService().environment());
        next.setOriginalPeerTechnology(edge.targetService().peerTechnology());
        next.setOriginalPeerBasis(edge.targetService().peerBasis());
        next.setMode(request.mode());
        next.setTargetEntityId(targetEntityId);
        next.setTargetName(target == null ? null : target.name());
        next.setTargetNamespace(target == null ? null : target.namespace());
        next.setTargetEnvironment(target == null ? null : source.environment());
        return persist(next);
    }

    private Decision declare(String workspace, ObservedService source, Change request) {
        if (request.sourceEntityId() == null || request.targetEntityId() == null
                || Objects.equals(request.sourceEntityId(), request.targetEntityId())) {
            throw badRequest("Declaration requires distinct registered source and target services");
        }
        ObserveEntity sourceEntity = requireRegisteredSource(
                workspace, source, request.sourceEntityId());
        CatalogTarget target = requireRegisteredTarget(
                workspace, sourceEntity.getId(), request.targetEntityId());
        if (request.start() != null || request.end() != null) {
            if (request.start() == null || request.end() == null || request.end() <= request.start()
                    || request.start() < 0
                    || request.end() - request.start() > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS) {
                throw badRequest("A valid declaration window is required");
            }
        }

        String key = ServiceDependencyDecision.declareDecisionKey(
                workspace, sourceEntity.getId(), target.entity().getId(), source.environment());
        var current = decisions.findByDecisionKeyAndWorkspaceId(key, workspace).orElse(null);
        if (current != null && declarationMatches(current, source, sourceEntity, target)) {
            return view(current);
        }
        requireRevision(current, request.revision());
        var next = current == null ? new ServiceDependencyDecision() : current;
        next.setDecisionKey(key);
        next.setWorkspaceId(workspace);
        next.setSourceServiceName(source.name());
        next.setSourceServiceNamespace(source.namespace());
        next.setSourceEnvironment(source.environment());
        next.setSourceEntityId(sourceEntity.getId());
        next.setStartTime(request.start());
        next.setEndTime(request.end());
        next.setEdgeId(null);
        next.setOriginalPeerName(null);
        next.setOriginalPeerNamespace(null);
        next.setOriginalPeerEnvironment(null);
        next.setOriginalPeerTechnology(null);
        next.setOriginalPeerBasis(null);
        next.setMode("declare");
        next.setTargetEntityId(target.entity().getId());
        next.setTargetName(target.name());
        next.setTargetNamespace(target.namespace());
        next.setTargetEnvironment(source.environment());
        return persist(next);
    }

    private Decision restore(String workspace, Change request) {
        if (request.id() == null) {
            throw badRequest("The displayed decision id is required");
        }
        if (request.revision() == null) {
            throw badRequest("The displayed decision revision is required");
        }
        ServiceDependencyDecision current = decisions.findByIdAndWorkspaceId(request.id(), workspace)
                .orElseThrow(() -> conflict("Dependency decision changed"));
        if (!restoreScopeMatches(current, request)
                || !Objects.equals(current.getRevision(), request.revision())) {
            throw conflict("Dependency decision changed");
        }
        try {
            decisions.delete(current);
            decisions.flush();
        } catch (ObjectOptimisticLockingFailureException ex) {
            throw conflict("Dependency decision changed");
        }
        return new Decision(current.getId(), "restore",
                peerName(current), current.getTargetEntityId(), current.getTargetName(),
                current.getEdgeId(), current.getRevision());
    }

    private boolean restoreScopeMatches(ServiceDependencyDecision current, Change request) {
        String serviceName = requiredText(request.serviceName(), "serviceName");
        String serviceNamespace = optionalText(request.serviceNamespace());
        String environment = optionalText(request.environment());
        String edgeId = optionalEdgeId(request.edgeId());
        return Objects.equals(current.getWorkspaceId(), workspace())
                && Objects.equals(current.getSourceServiceName(), serviceName)
                && Objects.equals(current.getSourceServiceNamespace(), serviceNamespace)
                && Objects.equals(current.getSourceEnvironment(), environment)
                && (edgeId == null || Objects.equals(current.getEdgeId(), edgeId))
                && (request.sourceEntityId() == null
                        || Objects.equals(current.getSourceEntityId(), request.sourceEntityId()))
                && (request.targetEntityId() == null
                        || Objects.equals(current.getTargetEntityId(), request.targetEntityId()));
    }

    private Decision persist(ServiceDependencyDecision decision) {
        try {
            return view(decisions.saveAndFlush(decision));
        } catch (ObjectOptimisticLockingFailureException | DataIntegrityViolationException ex) {
            throw conflict("Dependency decision changed");
        }
    }

    private ObserveEntity requireRegisteredSource(String workspace,
                                                  ObservedService source,
                                                  Long requestedEntityId) {
        Map<ServiceAssignment.Key, List<ObserveEntity>> matches =
                registry.matches(workspace, List.of(source.name()));
        List<ObserveEntity> candidates = matches.getOrDefault(source.assignmentKey(), List.of());
        if (candidates.size() != 1 || !registeredCatalogService(candidates.getFirst(), workspace)) {
            throw badRequest("Choose one registered source service in this workspace");
        }
        ObserveEntity entity = candidates.getFirst();
        if (requestedEntityId != null && !Objects.equals(entity.getId(), requestedEntityId)) {
            throw badRequest("Source entity does not match the logical catalog service");
        }
        return entity;
    }

    private CatalogTarget requireRegisteredTarget(String workspace,
                                                  Long sourceEntityId,
                                                  Long targetEntityId) {
        ObserveEntity target = entities.findFirstByWorkspaceIdAndId(workspace, targetEntityId).orElse(null);
        if (!registeredCatalogService(target, workspace)
                || Objects.equals(sourceEntityId, target.getId())) {
            throw badRequest("Choose a different registered target service in this workspace");
        }
        List<EntityIdentity> targetIdentities = identities.findIdentities(workspace, target.getId());
        return new CatalogTarget(target,
                logicalIdentity(targetIdentities, "service.name", entityName(target)),
                logicalIdentity(targetIdentities, "service.namespace", target.getNamespace()));
    }

    private boolean registeredCatalogService(ObserveEntity entity, String workspace) {
        return entity != null && "service".equals(entity.getType())
                && Objects.equals(entity.getWorkspaceId(), workspace);
    }

    private String logicalIdentity(List<EntityIdentity> identities, String key, String fallback) {
        if (identities == null) {
            return fallback;
        }
        return identities.stream()
                .filter(Objects::nonNull)
                .filter(identity -> key.equals(identity.getIdentityKey()))
                .map(EntityIdentity::getIdentityValue)
                .filter(StringUtils::hasText)
                .findFirst()
                .orElse(fallback);
    }

    private ObservedService observed(Change request) {
        String sourceName = requiredText(request.serviceName(), "serviceName");
        String sourceNamespace = optionalText(request.serviceNamespace());
        String sourceEnvironment = optionalText(request.environment());
        return new ObservedService(workspace(), sourceEnvironment, sourceNamespace, sourceName);
    }

    private boolean sourceMatches(ObservedService source, ObservedService observed) {
        return observed != null
                && Objects.equals(source.workspace(), observed.workspace())
                && Objects.equals(source.environment(), observed.environment())
                && Objects.equals(source.namespace(), observed.namespace())
                && Objects.equals(source.name(), observed.name());
    }

    private boolean edgeDecisionMatches(ServiceDependencyDecision current,
                                        ObservedService source,
                                        ObserveEntity sourceEntity,
                                        TraceCallTopologyEdgeInfo edge,
                                        Change request,
                                        CatalogTarget target) {
        return Objects.equals(current.getMode(), request.mode())
                && Objects.equals(current.getWorkspaceId(), source.workspace())
                && Objects.equals(current.getSourceServiceName(), source.name())
                && Objects.equals(current.getSourceServiceNamespace(), source.namespace())
                && Objects.equals(current.getSourceEnvironment(), source.environment())
                && Objects.equals(current.getSourceEntityId(), sourceEntity.getId())
                && Objects.equals(current.getEdgeId(), edge.id())
                && Objects.equals(current.getOriginalPeerName(), edge.targetService().name())
                && Objects.equals(current.getOriginalPeerNamespace(), edge.targetService().namespace())
                && Objects.equals(current.getOriginalPeerEnvironment(), edge.targetService().environment())
                && Objects.equals(current.getOriginalPeerTechnology(), edge.targetService().peerTechnology())
                && Objects.equals(current.getOriginalPeerBasis(), edge.targetService().peerBasis())
                && Objects.equals(current.getTargetEntityId(),
                        target == null ? null : target.entity().getId())
                && Objects.equals(current.getTargetEnvironment(),
                        target == null ? null : source.environment());
    }

    private boolean declarationMatches(ServiceDependencyDecision current,
                                       ObservedService source,
                                       ObserveEntity sourceEntity,
                                       CatalogTarget target) {
        return Objects.equals(current.getMode(), "declare")
                && Objects.equals(current.getWorkspaceId(), source.workspace())
                && Objects.equals(current.getSourceServiceName(), source.name())
                && Objects.equals(current.getSourceServiceNamespace(), source.namespace())
                && Objects.equals(current.getSourceEnvironment(), source.environment())
                && Objects.equals(current.getSourceEntityId(), sourceEntity.getId())
                && Objects.equals(current.getEdgeId(), null)
                && Objects.equals(current.getOriginalPeerName(), null)
                && Objects.equals(current.getOriginalPeerNamespace(), null)
                && Objects.equals(current.getOriginalPeerEnvironment(), null)
                && Objects.equals(current.getOriginalPeerTechnology(), null)
                && Objects.equals(current.getOriginalPeerBasis(), null)
                && Objects.equals(current.getTargetEntityId(), target.entity().getId())
                && Objects.equals(current.getTargetEnvironment(), source.environment());
    }

    private void requireRevision(ServiceDependencyDecision current, Long requestRevision) {
        if (current != null && !Objects.equals(current.getRevision(), requestRevision)) {
            throw conflict("Dependency decision changed");
        }
    }

    private Decision view(ServiceDependencyDecision decision) {
        return new Decision(decision.getId(), decision.getMode(), peerName(decision),
                decision.getTargetEntityId(), decision.getTargetName(),
                decision.getEdgeId(), decision.getRevision());
    }

    private String peerName(ServiceDependencyDecision decision) {
        return "declare".equals(decision.getMode())
                ? decision.getTargetName() : decision.getOriginalPeerName();
    }

    private String entityName(ObserveEntity entity) {
        return StringUtils.hasText(entity.getDisplayName()) ? entity.getDisplayName() : entity.getName();
    }

    private record CatalogTarget(ObserveEntity entity, String name, String namespace) {
    }

    private String workspace() {
        String workspace = AuthTokenScopes.normalizeWorkspaceId(AuthTokenRequestContext.currentWorkspaceId());
        if (!StringUtils.hasText(workspace)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "workspace_unavailable");
        }
        return workspace;
    }

    private String requiredText(String value, String field) {
        String text = optionalText(value);
        if (text == null) {
            throw badRequest(field + " is required");
        }
        return text;
    }

    private String optionalText(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String text = value.trim();
        if (text.length() > 128 || text.chars().anyMatch(Character::isISOControl)) {
            throw badRequest("Invalid dependency decision identity");
        }
        return text;
    }

    private String optionalEdgeId(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String text = value.trim();
        if (text.length() > 512 || text.chars().anyMatch(Character::isISOControl)) {
            throw badRequest("Invalid dependency edge identity");
        }
        return text;
    }

    private ResponseStatusException badRequest(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }

    private ResponseStatusException conflict(String reason) {
        return new ResponseStatusException(HttpStatus.CONFLICT, reason);
    }
}
