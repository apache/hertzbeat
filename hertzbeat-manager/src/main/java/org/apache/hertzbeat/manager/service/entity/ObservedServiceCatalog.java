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
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.pojo.dto.EntityDto;
import org.apache.hertzbeat.manager.setup.installation.InstallationRecordRepository;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Row;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Presents deployment evidence alongside its effective logical service registration. */
@Service
@RequiredArgsConstructor
public class ObservedServiceCatalog {
    private final EntityWorkspaceAccessService access;
    private final ObjectProvider<GreptimeServiceObservationRepository> observations;
    private final ObservedServiceRegistry registry;
    private final InstallationRecordRepository installation;
    private final EntityMutationWorkflowService mutations;

    /** Ambiguous automatic identities deliberately have no selected entity. */
    public record Entry(Row observation, Long entityId, boolean ambiguous) {
    }

    /** Stable ordering for an unchanged observation window. */
    public record Page(List<Entry> services, boolean hasMore) {
    }

    public Page list(long start, long end, String environment, int page, int size) {
        if (page < 0 || size < 1 || size > 100 || page > Integer.MAX_VALUE / size) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid service observation page");
        }
        var scope = scope(start, end, null, null, environment);
        var rows = read(scope, size + 1, page * size);
        var visible = rows.stream().limit(size).toList();
        var matches = registry.matches(scope.workspace(), visible.stream().map(Row::name).distinct().toList());
        var entries = visible.stream().map(row -> {
            var key = new ServiceAssignment.Key(scope.workspace(), row.namespace(), row.name());
            var candidates = matches.getOrDefault(key, List.of());
            return new Entry(row, candidates.size() == 1 ? candidates.getFirst().getId() : null, candidates.size() > 1);
        }).toList();
        return new Page(entries, rows.size() > size);
    }

    Scope serviceScope(long start, long end, String name, String namespace, String environment) {
        if (name == null || name.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Missing observed service");
        }
        return scope(start, end, name, namespace, environment);
    }

    private Scope scope(long start, long end, String name, String namespace, String environment) {
        return scope(start, end, null, environment, name, namespace, null);
    }

    Scope scope(long start, long end, String search, String environment, String name, String namespace,
                String serviceSelection) {
        try {
            return new Scope(access.currentRequestWorkspaceId(), start, end, text(search), text(environment),
                    text(name), text(namespace), selection(serviceSelection));
        } catch (IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid service observation scope", ex);
        }
    }

    private String text(String value) {
        if (value != null && (value.length() > 128 || value.chars().anyMatch(Character::isISOControl))) {
            throw new IllegalArgumentException("Invalid service identity");
        }
        return value == null || value.isEmpty() ? null : value;
    }

    List<Row> read(Scope scope, int limit, int offset) {
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.find(scope, limit, offset);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service observations unavailable", ex);
        }
    }

    void lockRegistration() {
        if (installation.lockInstallation() == null) {
            throw new IllegalStateException("Installation not ready");
        }
    }

    long register(ObservedService key) {
        var matches = registry.matches(key.workspace(), List.of(key.name()));
        var existing = matches.getOrDefault(key.assignmentKey(), List.of());
        if (existing.isEmpty() && matches.containsKey(key.assignmentKey())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Service was detached from the catalog");
        }
        if (existing.size() > 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ambiguous registered service identity");
        }
        return existing.isEmpty() ? create(key) : existing.getFirst().getId();
    }

    private long create(ObservedService key) {
        String suffix = key.assignmentKey().id().substring(0, 24);
        EntityDto dto = new EntityDto();
        dto.setEntity(ObserveEntity.builder().name("otel-" + suffix).displayName(key.name()).type("service")
                .namespace(key.namespace()).source("otel_resource").workspaceId(key.workspace()).build());
        List<EntityIdentity> aliases = new ArrayList<>();
        alias(aliases, "service.name", key.name());
        alias(aliases, "service.namespace", key.namespace());
        dto.setIdentities(aliases);
        return mutations.addEntity(dto);
    }

    private void alias(List<EntityIdentity> aliases, String key, String value) {
        if (value != null) {
            aliases.add(EntityIdentity.builder().identityType("manual").identityKey(key).identityValue(value).build());
        }
    }

    private Scope.Selection selection(String value) {
        String normalized = text(value);
        if (normalized == null) {
            return Scope.Selection.DEPLOYMENT;
        }
        return switch (normalized) {
            case "logical" -> Scope.Selection.LOGICAL;
            case "deployment" -> Scope.Selection.DEPLOYMENT;
            default -> throw new IllegalArgumentException("Invalid service selection");
        };
    }

    List<Row> read(Scope scope, int limit) {
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            return repository.find(scope, limit);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service observations unavailable", ex);
        }
    }
}
