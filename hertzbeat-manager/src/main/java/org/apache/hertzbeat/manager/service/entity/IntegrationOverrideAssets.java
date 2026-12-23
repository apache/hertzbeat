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
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.apache.hertzbeat.manager.service.impl.PersesDashboardDocumentValidator;
import org.apache.hertzbeat.observability.ingestion.normalization.IntegrationOverrides.Name;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Resolves accessible dashboard queries and native monitor bindings that reference an override. */
@Service
@RequiredArgsConstructor
public class IntegrationOverrideAssets {
    private final ObservedServiceRegistry registry;
    private final EntityMonitorBindDao bindings;
    private final SignalDashboardDao dashboards;
    private final EntityTraceQueryService traces;
    private final ObjectMapper json;

    /** A board with a scoped panel or a trace predicate whose service-name match can change. */
    public record Board(String key, String title, boolean spanFilter) {
    }

    /** ID-bound monitors remain linked when the SDK span attribute changes. */
    public record Assets(List<Board> dashboards, List<EntityMonitorBindDao.MonitorLink> monitors) {
    }

    public Assets inspect(String workspace, Name name) {
        var entities = registry.matches(workspace, List.of(name.overrideService())).entrySet().stream()
                .filter(entry -> name.overrideService().equals(entry.getKey().name())).flatMap(entry -> entry.getValue().stream())
                .map(ObserveEntity::getId).distinct().toList();
        var monitors = entities.isEmpty() ? List.<EntityMonitorBindDao.MonitorLink>of() : bindings.monitorLinks(workspace, entities);
        var boards = new ArrayList<Board>();
        var page = PageRequest.of(0, 32);
        while (true) {
            var batch = dashboards.findVisible(workspace, page);
            for (var board : batch) {
                var impact = new Impact(name);
                try {
                    if (board.getDocument() != null && PersesDashboardDocumentValidator.VERSION.equals(board.getVersion())) {
                        inspectDocument(json.readTree(board.getDocument()), impact);
                    }
                } catch (JacksonException unsupportedDocument) {
                    // The dashboard reader cannot execute a malformed document.
                    continue;
                }
                if (impact.scoped || impact.filter) {
                    boards.add(new Board(board.getDashboardKey(), board.getTitle(), impact.filter));
                }
            }
            if (!batch.hasNext()) {
                return new Assets(List.copyOf(boards), monitors);
            }
            page = page.next();
        }
    }

    private void inspectDocument(JsonNode document, Impact impact) {
        var variables = document.at("/spec/variables");
        for (var panel : document.at("/spec/panels")) {
            var options = panel.at("/spec/plugin/spec");
            impact.scoped |= impact.name.overrideService().equals(options.path("serviceName").asString(""))
                    || impact.name.overrideService().equals(options.path("centerService").asString(""));
            for (var query : panel.at("/spec/queries")) {
                var source = query.at("/spec/plugin/spec/query");
                String service = source.at("/context/serviceName").asString("");
                boolean variable = "${serviceName}".equals(service);
                boolean alias = impact.name.overrideService().equals(service)
                        || variable && listsService(variables, impact.name.overrideService(), false);
                boolean base = service.isEmpty() || impact.name.baseService().equals(service)
                        || variable && listsService(variables, impact.name.baseService(), true);
                impact.query("traces".equals(source.path("signal").asString("")), alias, base,
                        source.path("resourceFilter").asString(""), source.path("attributeFilter").asString(""));
            }
        }
    }

    private static boolean listsService(JsonNode variables, String service, boolean allowTextInput) {
        for (var variable : variables) {
            if ("serviceName".equals(variable.at("/spec/name").asString(""))) {
                if ("TextVariable".equals(variable.path("kind").asString(""))) {
                    return allowTextInput || service.equals(variable.at("/spec/value").asString(""));
                }
                for (var option : variable.at("/spec/plugin/spec/values")) {
                    if (service.equals(option.asString(""))) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private final class Impact {
        private final Name name;
        private boolean scoped;
        private boolean filter;

        private Impact(Name name) {
            this.name = name;
        }

        private void query(boolean trace, boolean alias, boolean base, String resourceFilter, String attributeFilter) {
            if (!trace) {
                scoped |= alias;
                return;
            }
            try {
                scoped |= alias && traces.matchesServiceFilter(resourceFilter, name.overrideService());
                filter |= base && traces.matchesServiceFilter(resourceFilter, name.baseService())
                        && traces.changesSpanServiceFilter(attributeFilter, name.overrideService(), name.baseService());
            } catch (IllegalArgumentException unsupportedFilter) {
                // Historical documents can contain filters that the trace reader cannot execute.
            }
        }
    }
}
