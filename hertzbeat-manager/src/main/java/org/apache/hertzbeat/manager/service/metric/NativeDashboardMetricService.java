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

package org.apache.hertzbeat.manager.service.metric;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.metric.NativeMetricSystemDimensions;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.apache.hertzbeat.manager.service.AppService;
import org.apache.hertzbeat.warehouse.repository.NativeDashboardSamples;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** Resolves user-facing template keys to a bounded, workspace-owned native metric query. */
@Service
public class NativeDashboardMetricService {
    /** Monitor identity shown in the picker and chart legend. */
    public record Target(long id, String name, String app, String instance) {
        static Target of(Monitor monitor) {
            return new Target(monitor.getId(), monitor.getName(), monitor.getApp(), monitor.getInstance());
        }
    }

    /** Template field metadata including localized names and the declared unit. */
    public record Field(String key, Map<String, String> names, String unit) { }

    /** Numeric fields and row dimensions in one visible metric group. */
    public record Group(String key, Map<String, String> names, List<Field> fields, List<Field> dimensions) { }

    /** A bounded query response for a single authorized monitor. */
    public record Sample(Target monitor, String unit, Integer intervalSeconds, NativeDashboardSamples.Result result) { }

    private final MonitorDao monitors;
    private final AppService apps;
    private final NativeDashboardSamples queries;

    public NativeDashboardMetricService(MonitorDao monitors, AppService apps, NativeDashboardSamples queries) {
        this.monitors = monitors;
        this.apps = apps;
        this.queries = queries;
    }

    public List<Target> search(String app, String search, int page) {
        if (page < 0 || page > 10000 || search.length() > 128 || app != null && app.length() > 128) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return monitors.searchDashboardMonitors(workspace(), app, search, PageRequest.of(page, 50))
                .stream().map(Target::of).toList();
    }

    public List<Group> catalog(long id) {
        return catalog(owned(id));
    }

    private List<Group> catalog(Monitor monitor) {
        var job = MonitorMetricQueryContract.definition(apps, monitor);
        if (job == null || job.getMetrics() == null) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Monitor definition unavailable");
        }
        return job.getMetrics().stream().filter(Metrics::isVisible).filter(group -> group.getFields() != null)
                .map(group -> new Group(group.getName(), names(group.getI18n()),
                        group.getFields().stream().filter(f -> !f.isLabel() && f.getType() == CommonConstants.TYPE_NUMBER)
                                .filter(f -> !NativeMetricSystemDimensions.isReserved(f.getField())).map(this::field).toList(),
                        group.getFields().stream().filter(Metrics.Field::isLabel)
                                .filter(f -> !NativeMetricSystemDimensions.isReserved(f.getField())).map(this::field).toList()))
                .filter(group -> !group.fields().isEmpty()).toList();
    }

    private Field field(Metrics.Field field) {
        return new Field(field.getField(), names(field.getI18n()), field.getUnit());
    }

    private Map<String, String> names(Map<String, String> names) {
        return names == null ? Map.of() : names;
    }

    public Sample query(long id, String app, String group, String field, String dimension, long start, long end) {
        Monitor monitor = owned(id);
        Field selected = validateField(monitor, app, group, field, dimension);
        String table = MonitorMetricQueryContract.historyApp(monitor) + "_" + group;
        Integer interval = monitor.getType() == CommonConstants.MONITOR_TYPE_NORMAL && !"cron".equalsIgnoreCase(monitor.getScheduleType())
                ? monitor.getIntervals() : null;
        return new Sample(Target.of(monitor), selected.unit(), interval != null && interval > 0 ? interval : null,
                queries.read(workspace(), id, table, field, dimension, start, end));
    }

    public Field validateField(Monitor monitor, String app, String group, String field, String dimension) {
        if (!Objects.equals(monitor.getApp(), app)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Monitor type has changed");
        }
        return validateField(catalog(monitor), group, field, dimension);
    }

    private Field validateField(List<Group> groups, String group, String field, String dimension) {
        Group definition = groups.stream().filter(g -> g.key().equals(group)).findFirst()
                .orElseThrow(NativeDashboardMetricService::invalidField);
        Field selected = definition.fields().stream().filter(f -> f.key().equals(field)).findFirst()
                .orElseThrow(NativeDashboardMetricService::invalidField);
        if (dimension != null && definition.dimensions().stream().noneMatch(f -> f.key().equals(dimension))) {
            throw invalidField();
        }
        return selected;
    }

    /** Validates every saved reference using current ownership and template metadata. */
    public void authorizeDocument(JsonNode document, boolean workspaceDashboard) {
        var spec = document.path("spec");
        var selector = spec.path("monitorSelector");
        var checked = new HashMap<Long, Monitor>();
        var catalogs = new HashMap<Long, List<Group>>();
        long defaultId = selector.path("defaultId").asLong();
        if (!selector.isMissingNode()) {
            requireWorkspaceDashboard(workspaceDashboard);
            var monitor = owned(defaultId);
            if (!monitor.getApp().equals(selector.path("app").asText())) {
                throw invalidField();
            }
            checked.put(defaultId, monitor);
        }
        for (JsonNode panel : spec.path("panels")) {
            for (JsonNode query : panel.at("/spec/queries")) {
                var metric = query.at("/spec/plugin/spec/query/metric");
                var source = metric.path("monitor");
                if (source.isMissingNode()) {
                    continue;
                }
                requireWorkspaceDashboard(workspaceDashboard);
                var ids = new ArrayList<Long>();
                source.path("ids").forEach(id -> ids.add(id.asLong()));
                if (ids.isEmpty()) {
                    ids.add(defaultId);
                }
                for (long id : ids) {
                    var monitor = checked.computeIfAbsent(id, this::owned);
                    if (!monitor.getApp().equals(source.path("app").asText())) {
                        throw invalidField();
                    }
                    validateField(catalogs.computeIfAbsent(id, key -> catalog(monitor)), source.path("group").asText(),
                            metric.path("name").asText(), source.has("dimension") ? source.get("dimension").asText() : null);
                }
            }
        }
    }

    private void requireWorkspaceDashboard(boolean workspaceDashboard) {
        if (!workspaceDashboard) {
            throw new IllegalArgumentException("signal_dashboard_workspace_copy_required");
        }
    }

    public Monitor owned(long id) {
        String workspace = workspace();
        return monitors.findById(id).filter(m -> workspace.equals(m.getWorkspaceId()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN));
    }

    public static String workspace() {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (!StringUtils.hasText(workspace)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return workspace;
    }

    private static ResponseStatusException invalidField() {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "The selected template field is unavailable");
    }
}
