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

package org.apache.hertzbeat.manager.service.logs;

import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.observability.dto.investigation.InvestigationWindow;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService.CatalogTarget;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityResolutionService;
import org.apache.hertzbeat.warehouse.repository.GreptimeLogResourceContext;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.LogQuery;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

/** Resolves links for one stored log against the authenticated catalog and the selected telemetry source. */
@Service
@Slf4j
@RequiredArgsConstructor
public class LogResourceContextService {
    private static final Set<String> HOST_TYPES = Set.of("host");
    private static final Set<String> CONTAINER_TYPES = Set.of("k8s_workload", "service");
    private final EntityIdentityQueryService identities;
    private final EntityIdentityResolutionService normalization;
    private final ObjectProvider<GreptimeLogResourceContext> repositories;

    /** Independently resolved catalog and browser destinations. */
    public record Result(String workspaceId, String logRecordUid, InvestigationWindow window, CatalogTarget host,
                         CatalogTarget container, GreptimeLogResourceContext.Session browserSession, boolean catalogUnavailable,
                         boolean sessionUnavailable) { }

    public Result read(LogQuery query) {
        var repository = repositories.getIfAvailable();
        if (repository == null) throw new TelemetryStorageUnavailableException();
        GreptimeLogResourceContext.Keys keys;
        try {
            keys = repository.selected(query).orElse(null);
        } catch (RuntimeException e) {
            log.warn("Log resource identity lookup failed", e);
            throw new TelemetryStorageUnavailableException();
        }
        var window = new InvestigationWindow(query.start(), query.end());
        if (keys == null) return new Result(query.workspaceId(), query.logRecordUid(), window, null, null, null, false, false);
        CatalogTarget host = null;
        CatalogTarget container = null;
        boolean catalogUnavailable = false;
        try {
            host = keys.hostId() != null ? target(query.workspaceId(), HOST_TYPES, "host.id", keys.hostId())
                    : target(query.workspaceId(), HOST_TYPES, "host.name", keys.hostName());
            container = target(query.workspaceId(), CONTAINER_TYPES, "container.id", keys.containerId());
        } catch (RuntimeException e) {
            catalogUnavailable = true;
            log.warn("Related catalog resources unavailable", e);
        }
        GreptimeLogResourceContext.Session session = null;
        boolean sessionUnavailable = false;
        try {
            session = repository.browserSession(query, keys);
        } catch (RuntimeException e) {
            sessionUnavailable = true;
            log.warn("Related browser activity unavailable", e);
        }
        return new Result(query.workspaceId(), query.logRecordUid(), window, host, container, session, catalogUnavailable, sessionUnavailable);
    }

    private CatalogTarget target(String workspace, Set<String> types, String key, String value) {
        return value == null ? null : identities.findUniqueCatalogTarget(workspace, types, key, normalization.normalizeIdentityValue(key, value));
    }
}
