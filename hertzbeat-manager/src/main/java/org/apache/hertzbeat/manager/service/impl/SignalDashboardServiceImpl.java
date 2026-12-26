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

package org.apache.hertzbeat.manager.service.impl;

import org.apache.hertzbeat.manager.service.metric.NativeDashboardMetricService;
import org.apache.hertzbeat.manager.service.dashboard.DashboardHttpActions;
import java.time.LocalDateTime;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.common.entity.dto.SignalDashboard;
import org.apache.hertzbeat.common.entity.manager.SignalDashboardEntity;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.apache.hertzbeat.manager.service.SignalDashboardService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceAccessService;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

/**
 * Signal dashboard service implementation.
 */
@Service
@RequiredArgsConstructor
@Transactional(rollbackFor = Exception.class)
public class SignalDashboardServiceImpl implements SignalDashboardService {

    private final SignalDashboardDao signalDashboardDao;
    private final PersesDashboardDocumentValidator documentValidator;
    private final NativeDashboardMetricService nativeMetrics;
    private final DashboardHttpActions httpActions;
    private final EntityWorkspaceAccessService entityAccess;

    private void authorizeServicePanels(String workspace, JsonNode document) {
        for (var panel : document.at("/spec/panels")) {
            var plugin = panel.at("/spec/plugin");
            String kind = plugin.path("kind").asText();
            if (!"HertzBeatServiceMap".equals(kind) && !"HertzBeatEndpointChart".equals(kind)) {
                continue;
            }
            var options = plugin.path("spec");
            if (workspace == null || (options.has("focusEntityId")
                    && entityAccess.findAccessibleEntityById(options.path("focusEntityId").asLong(), workspace).isEmpty())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN);
            }
        }
    }

    @Override
    @Transactional(readOnly = true)
    public List<SignalDashboard> listSignalDashboards(String creator) {
        requireText(creator, "creator");
        return signalDashboardDao.findVisible(NativeDashboardMetricService.workspace())
                .stream()
                .map(this::toDto)
                .toList();
    }

    @Override
    public SignalDashboard upsertSignalDashboard(String creator, SignalDashboard dashboard) {
        String normalizedCreator = requireText(creator, "creator");
        if (dashboard == null) {
            throw new IllegalArgumentException("Signal dashboard is required");
        }
        String dashboardKey = normalizeDashboardKey(dashboard.getDashboardKey());
        JsonNode document = dashboard.getDocument();
        if (document == null) {
            throw new IllegalArgumentException("signal_dashboard_document_required");
        }
        if (!PersesDashboardDocumentValidator.VERSION.equals(dashboard.getVersion())) {
            throw new IllegalArgumentException("signal_dashboard_document_version_invalid");
        }
        documentValidator.validate(dashboardKey, document);
        String title = documentValidator.title(document);
        String description = documentValidator.description(document);
        String tags = documentValidator.tags(document);
        consistentMetadata(dashboard.getTitle(), title);
        consistentMetadata(dashboard.getDescription(), description);
        consistentMetadata(dashboard.getTags(), tags);
        SignalDashboardEntity entity = signalDashboardDao.findByDashboardKey(dashboardKey).orElse(null);
        String workspace = NativeDashboardMetricService.workspace();
        requireVisible(entity, workspace);
        checkRevision(entity, dashboard.getRevision());
        if (entity == null) {
            entity = SignalDashboardEntity.builder().workspaceId(workspace).creator(normalizedCreator).dashboardKey(dashboardKey)
                    .layout("[]").widgets("[]").createTime(LocalDateTime.now()).build();
        } else if (entity.getDocument() == null || !PersesDashboardDocumentValidator.VERSION.equals(entity.getVersion())) {
            throw new IllegalArgumentException("signal_dashboard_document_version_invalid");
        }
        authorizeServicePanels(entity.getWorkspaceId(), document);
        httpActions.authorizeDocument(entity.getWorkspaceId(), document);
        nativeMetrics.authorizeDocument(document, entity.getWorkspaceId() != null);
        entity.setTitle(title);
        entity.setDescription(description);
        entity.setTags(tags);
        entity.setDocument(document.toString());
        entity.setVersion(PersesDashboardDocumentValidator.VERSION);
        entity.setUpdateTime(LocalDateTime.now());
        return toDto(signalDashboardDao.saveAndFlush(entity));
    }

    @Override
    public void deleteSignalDashboard(String creator, String dashboardKey, long revision) {
        requireText(creator, "creator");
        if (revision < 0) {
            throw new IllegalArgumentException("signal_dashboard_revision_invalid");
        }
        SignalDashboardEntity entity = signalDashboardDao.findByDashboardKey(normalizeDashboardKey(dashboardKey))
                .orElseThrow(SignalDashboardConflictException::new);
        requireVisible(entity, NativeDashboardMetricService.workspace());
        checkRevision(entity, revision);
        signalDashboardDao.delete(entity);
        signalDashboardDao.flush();
    }

    private void requireVisible(SignalDashboardEntity entity, String workspace) {
        if (entity != null && entity.getWorkspaceId() != null && !entity.getWorkspaceId().equals(workspace)) {
            throw new SignalDashboardConflictException();
        }
    }

    private void checkRevision(SignalDashboardEntity entity, Long revision) {
        if (entity == null ? revision != null : revision == null || revision < 0 || !revision.equals(entity.getRevision())) {
            throw new SignalDashboardConflictException();
        }
    }

    private void consistentMetadata(String supplied, String derived) {
        if (supplied != null && !supplied.equals(derived)) {
            throw new IllegalArgumentException("signal_dashboard_document_metadata_conflict");
        }
    }

    private String normalizeDashboardKey(String dashboardKey) {
        String normalized = requireText(dashboardKey, "dashboardKey");
        if (!normalized.matches("[A-Za-z0-9_.:-]{1,128}")) {
            throw new IllegalArgumentException("Invalid signal dashboard key");
        }
        return normalized;
    }

    private String requireText(String value, String field) {
        String normalized = StringUtils.trimToNull(value);
        if (normalized == null) {
            throw new IllegalArgumentException(field + " is required");
        }
        return normalized;
    }

    private SignalDashboard toDto(SignalDashboardEntity entity) {
        return SignalDashboard.builder()
                .id(entity.getId())
                .sharingScope(entity.getWorkspaceId() == null ? "installation" : "workspace")
                .dashboardKey(entity.getDashboardKey())
                .title(entity.getTitle())
                .description(entity.getDescription())
                .tags(entity.getTags())
                .version(entity.getVersion())
                .document(entity.getDocument() == null ? null : JsonUtil.fromJson(entity.getDocument(), JsonNode.class))
                .revision(entity.getRevision())
                .createTime(entity.getCreateTime())
                .updateTime(entity.getUpdateTime())
                .build();
    }
}
