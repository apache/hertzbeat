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
import jakarta.validation.constraints.Size;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceAssignmentDao;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Explicit operator decisions take precedence over discovery in every deployment of the service. */
@Service
@RequiredArgsConstructor
public class ServiceAssignmentService {
    private final ObservedServiceCatalog catalog;
    private final ServiceAssignmentDao assignments;
    private final ObserveEntityDao entities;

    /** A missing target blocks automatic matching until the operator chooses a new mode. */
    public record State(String mode, Long entityId, Long revision) {
    }

    /** A reviewed change for the observed identity and the revision displayed to the operator. */
    public record Change(long start, long end, @NotBlank @Size(max = 128) String serviceName,
                         @Size(max = 128) String serviceNamespace, @Size(max = 128) String environment,
                         @NotBlank String mode, @Positive Long entityId, Long revision) {
    }

    public State read(long start, long end, String name, String namespace, String environment) {
        var service = observed(start, end, name, namespace, environment);
        return state(assignments.findById(service.id()).orElse(null));
    }

    @Transactional
    public State change(Change request) {
        var service = observed(request.start(), request.end(), request.serviceName(), request.serviceNamespace(), request.environment());
        catalog.lockRegistration();
        var key = service.id();
        var current = assignments.findById(key).orElse(null);
        var previous = state(current);
        if (!Objects.equals(previous.revision(), request.revision())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Service assignment changed");
        }
        if ("assigned".equals(request.mode())) {
            if (request.entityId() == null || entities.findFirstByWorkspaceIdAndId(service.workspace(), request.entityId())
                    .filter(target -> service.workspace().equals(target.getWorkspaceId()) && "service".equals(target.getType())).isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a catalog service in this workspace");
            }
        } else if (request.entityId() != null || !("automatic".equals(request.mode()) || "detached".equals(request.mode()))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid service assignment");
        }
        if (previous.mode().equals(request.mode()) && Objects.equals(previous.entityId(), request.entityId())) {
            return previous;
        }
        var next = current == null ? new ServiceAssignment(service) : current;
        next.apply(request.mode(), request.entityId());
        return state(assignments.saveAndFlush(next));
    }

    // Serialize with change() and invalidate all displayed revisions in the deletion transaction.
    void removeTarget(String workspace, long entityId) {
        catalog.lockRegistration();
        assignments.removeTarget(workspace, entityId);
    }

    private ServiceAssignment.Key observed(long start, long end, String name, String namespace, String environment) {
        var scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (catalog.read(scope, 1, 0).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Service has no observations in this window");
        }
        return new ServiceAssignment.Key(scope.workspace(), scope.exactNamespace(), scope.exactName());
    }

    private State state(ServiceAssignment value) {
        if (value == null) {
            return new State("automatic", null, null);
        }
        String mode = value.getAssignmentMode();
        if ("assigned".equals(mode) && value.getEntityId() == null) {
            mode = "missing";
        }
        return new State(mode, value.getEntityId(), value.getRevision());
    }
}
