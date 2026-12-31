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

import java.time.LocalDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.entity.manager.MonitorMetricLayoutEntity;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.manager.dao.MonitorMetricLayoutDao;
import org.apache.hertzbeat.manager.service.MonitorMetricLayoutConflictException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Personal Metrics catalog columns in the existing revision-checked layout store. */
@Service
@RequiredArgsConstructor
@Transactional
public class MetricCatalogColumns {
    private static final Set<String> FIELDS = Set.of("metricName", "source", "declaredType", "declaredUnit",
            "lastSampleAt", "lastReceivedAt", "lastQueriedAt", "description", "originalName", "temporality", "sampleUnit");
    private final MonitorMetricLayoutDao layouts;

    /** A complete layout. Reset persists the default layout so a stale browser cannot re-import old choices. */
    public record Layout(List<String> visible, Map<String, Integer> widths) {
        public Layout {
            if (visible == null || visible.isEmpty() || visible.size() > FIELDS.size() || !visible.contains("metricName")
                    || visible.stream().anyMatch(id -> id == null || !FIELDS.contains(id))
                    || new HashSet<>(visible).size() != visible.size() || widths == null || widths.size() > FIELDS.size()
                    || widths.entrySet().stream().anyMatch(e -> !FIELDS.contains(e.getKey()) || e.getValue() == null
                    || e.getValue() < 64 || e.getValue() > 2000)) {
                throw new IllegalArgumentException("Invalid metric catalog columns");
            }
            visible = List.copyOf(visible);
            widths = Map.copyOf(widths);
        }
    }

    /** A null revision requests insertion only. */
    public record Document(UUID revision, Layout layout) {
    }

    @Transactional(readOnly = true)
    public Document get(String creator, String workspace) {
        return layouts.findByCreatorAndApplication(creator, application(workspace))
                .map(row -> new Document(UUID.fromString(row.getRevision()), JsonUtil.fromJson(row.getLayoutDocument(), Layout.class)))
                .orElse(null);
    }

    public Document save(String creator, String workspace, Document request) {
        if (request == null || request.layout() == null) {
            throw new IllegalArgumentException("Missing metric catalog layout");
        }
        String app = application(workspace);
        UUID revision = UUID.randomUUID();
        String document = JsonUtil.toJson(request.layout());
        if (request.revision() == null) {
            LocalDateTime now = LocalDateTime.now();
            try {
                layouts.saveAndFlush(MonitorMetricLayoutEntity.builder().creator(creator).application(app)
                        .schemaVersion(1).layoutDocument(document).revision(revision.toString())
                        .createTime(now).updateTime(now).build());
            } catch (DataIntegrityViolationException duplicate) {
                throw new MonitorMetricLayoutConflictException();
            }
        } else if (layouts.updateLayoutIfRevision(creator, app, document, 1, revision.toString(),
                request.revision().toString()) != 1) {
            throw new MonitorMetricLayoutConflictException();
        }
        return new Document(revision, request.layout());
    }

    private String application(String workspace) {
        // The monitor layout endpoint cannot address this namespace. Hash to fit its fixed-size application column.
        return "@metric-catalog/" + DigestUtils.sha256Hex(workspace);
    }
}
