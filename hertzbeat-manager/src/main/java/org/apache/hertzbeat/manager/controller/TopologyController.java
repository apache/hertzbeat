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

package org.apache.hertzbeat.manager.controller;

import jakarta.validation.constraints.NotBlank;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.support.exception.CommonException;
import org.apache.hertzbeat.manager.pojo.dto.EntityTopologyGraphInfo;
import org.apache.hertzbeat.manager.service.entity.EntityTopologyQueryService;
import org.apache.hertzbeat.manager.service.entity.ServiceRelationQueryService;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository.ServiceGraphFocus;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Topology read API.
 */
@Tag(name = "Topology API")
@RestController
@RequestMapping(path = "/api/topology", produces = {APPLICATION_JSON_VALUE})
public class TopologyController {

    private final EntityTopologyQueryService entityTopologyQueryService;
    private final ObservabilityQueryAdmissionService queryAdmissionService;

    private final ServiceRelationQueryService relations;

    public TopologyController(EntityTopologyQueryService entityTopologyQueryService,
                              ObservabilityQueryAdmissionService queryAdmissionService, ServiceRelationQueryService relations) {
        this.relations = relations;
        this.entityTopologyQueryService = entityTopologyQueryService;
        this.queryAdmissionService = queryAdmissionService;
    }

    @GetMapping
    @Operation(summary = "Get topology graph", description = "Get an API-backed entity topology graph")
    public ResponseEntity<Message<EntityTopologyGraphInfo>> getTopologyGraph(
            @Parameter(description = "Focus entity ID", example = "87584674384")
            @RequestParam(required = false) Long focusEntityId,
            @Parameter(description = "Topology traversal depth", example = "1")
            @RequestParam(defaultValue = "1") int depth,
            @Parameter(description = "Deployment environment", example = "prod")
            @RequestParam(required = false) String environment,
            @Parameter(description = "Topology source kind", example = "entity-relation")
            @RequestParam(required = false) String sourceKind,
            @Parameter(description = "Start time in epoch milliseconds", example = "1710000000000")
            @RequestParam(required = false) Long start,
            @Parameter(description = "End time in epoch milliseconds", example = "1710003600000")
            @RequestParam(required = false) Long end,
            @Parameter(description = "Relationship type filter", example = "depends_on")
            @RequestParam(required = false) String relationType,
            @Parameter(description = "Hide internal telemetry relationships", example = "true")
            @RequestParam(required = false) Boolean hideInternal,
            @Parameter(description = "Edge page index", example = "0")
            @RequestParam(required = false) Integer pageIndex,
            @Parameter(description = "Edge page size", example = "50")
            @RequestParam(required = false) Integer pageSize) {
        String trustedWorkspaceId = currentWorkspace();
        EntityTopologyGraphInfo graph = queryAdmissionService.execute("topology",
                () -> entityTopologyQueryService.buildFocusedTopology(
                        trustedWorkspaceId, focusEntityId, depth, environment, sourceKind, start, end,
                        relationType, hideInternal, pageIndex, pageSize));
        return ResponseEntity.ok(Message.success(graph));
    }

    @GetMapping("/service")
    public ResponseEntity<Message<EntityTopologyGraphInfo>> serviceDependencies(
            @RequestParam @NotBlank @Size(max = 128) String centerService,
            @RequestParam(required = false) @Size(max = 128) String centerNamespace,
            @RequestParam(defaultValue = "both") @Pattern(regexp = "both|upstream|downstream") String direction,
            @RequestParam(defaultValue = "1") @Min(1) @Max(2) int depth,
            @RequestParam(required = false) String environment, @RequestParam long start, @RequestParam long end,
            @RequestParam(defaultValue = "true") boolean hideInternal, @RequestParam(required = false) String relationType,
            @RequestParam(defaultValue = "0") Integer pageIndex, @RequestParam(defaultValue = "25") Integer pageSize) {
        if (start < 0 || end <= start || end - start > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS) {
            throw new ObservabilityQueryRequestException();
        }
        String workspace = currentWorkspace();
        return ResponseEntity.ok(Message.success(queryAdmissionService.execute("topology",
                () -> entityTopologyQueryService.serviceDependencies(workspace, environment, start, end,
                        new ServiceGraphFocus(centerService, centerNamespace, direction, depth),
                        hideInternal, relationType, pageIndex, pageSize))));
    }

    @GetMapping("/relations")
    @Operation(summary = "Page through observed service calls and inferred dependencies")
    public Message<ServiceRelationQueryService.Page> relations(@RequestParam long start, @RequestParam long end,
            @RequestParam(required = false) @Size(max = 128) String environment,
            @RequestParam(required = false) @Size(min = 1, max = 128) String centerService,
            @RequestParam(required = false) @Size(max = 128) String centerNamespace,
            @RequestParam(defaultValue = "both") @Pattern(regexp = "both|upstream|downstream") String direction,
            @RequestParam(defaultValue = "1") @Min(1) @Max(2) int depth,
            @RequestParam(defaultValue = "true") boolean hideInternal, @RequestParam(required = false) String relationType,
            @RequestParam(required = false) @Size(max = 110) String after) {
        if (start < 0 || end <= start || end - start > Duration.ofDays(30).toMillis()
                || centerService == null && (centerNamespace != null || !"both".equals(direction))
                || centerService != null && centerService.isBlank()) {
            throw new ObservabilityQueryRequestException();
        }
        String workspace = currentWorkspace();
        var focus = centerService == null ? null : new ServiceGraphFocus(centerService, centerNamespace, direction, depth);
        return Message.success(queryAdmissionService.execute("topology", () -> relations.relations(
                workspace, start, end, environment, focus, hideInternal, relationType, after)));
    }

    private String currentWorkspace() {
        String workspaceId = AuthTokenRequestContext.currentWorkspaceId();
        if (!StringUtils.hasText(workspaceId)) {
            throw new CommonException("topology_workspace_unavailable");
        }
        return AuthTokenScopes.normalizeWorkspaceId(workspaceId);
    }
}
