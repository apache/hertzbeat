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

package org.apache.hertzbeat.manager.service.metrics;

import jakarta.persistence.EntityManager;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.entity.manager.SignalDashboardEntity;
import org.apache.hertzbeat.manager.service.impl.PersesDashboardDocumentValidator;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Reads bounded pages of current definitions. Cursors advance over examined assets, including nonmatches. */
@Service
@RequiredArgsConstructor
public class MetricCatalogUsage {
    private static final int PAGE_SIZE = 24;
    private final EntityManager entities;
    private final ObjectMapper json;
    private final MetricAlertReferences alerts;
    private final PersesDashboardDocumentValidator dashboards;

    /** Reference locations within the saved definition. */
    public record Asset(String key, String title, List<String> locations) {
    }

    /** A non-null continuation means that more definitions remain to examine. */
    public record Page(List<Asset> items, Long nextAfter, boolean incomplete) {
    }

    public Page dashboards(String workspace, String metric, long after) {
        var boards = entities.createQuery("select d from SignalDashboardEntity d where d.id > :after"
                        + " and (d.workspaceId = :workspace or d.workspaceId is null) order by d.id", SignalDashboardEntity.class)
                .setParameter("after", after).setParameter("workspace", workspace).setMaxResults(PAGE_SIZE + 1).getResultList();
        var items = new ArrayList<Asset>();
        for (var board : boards.stream().limit(PAGE_SIZE).toList()) {
            if (board.getDocument() == null || !PersesDashboardDocumentValidator.VERSION.equals(board.getVersion())) {
                continue;
            }
            try {
                var document = json.readTree(board.getDocument());
                var locations = dashboardLocations(document, metric);
                if (!locations.isEmpty()) {
                    dashboards.validate(board.getDashboardKey(), document);
                    items.add(new Asset(board.getDashboardKey(), board.getTitle(), locations));
                }
            } catch (JacksonException | IllegalArgumentException invalidDocument) {
                // The dashboard runtime cannot execute a malformed saved document.
            }
        }
        return new Page(items, boards.size() > PAGE_SIZE ? boards.get(PAGE_SIZE - 1).getId() : null, false);
    }

    static List<String> dashboardLocations(JsonNode document, String metric) {
        var found = new ArrayList<String>();
        for (var entry : document.at("/spec/panels").properties()) {
            var queries = entry.getValue().at("/spec/queries");
            for (int index = 0; index < queries.size(); index++) {
                var plugin = queries.path(index).at("/spec/plugin");
                var query = plugin.at("/spec/query");
                if (!"HertzBeatTimeSeriesQuery".equals(plugin.path("kind").asString(""))
                        || !"metrics".equals(query.path("signal").asString(""))) {
                    continue;
                }
                String path = "/spec/panels/" + entry.getKey() + "/spec/queries/" + index + "/spec/plugin/spec/query";
                if ("time-series".equals(query.path("queryKind").asString("")) && !query.path("metric").has("monitor")
                        && metric.equals(query.at("/metric/name").asString(""))) {
                    found.add(path + "/metric/name");
                } else if ("composition".equals(query.path("queryKind").asString(""))) {
                    var rows = query.at("/plan/queries");
                    for (int row = 0; row < rows.size(); row++) {
                        if (metric.equals(rows.path(row).path("metric").asString(""))) {
                            found.add(path + "/plan/queries/" + row + "/metric");
                        }
                    }
                }
            }
        }
        return List.copyOf(found);
    }

    public Page rules(String workspace, String metric, long after) {
        var rules = entities.createQuery("select r from AlertDefine r where r.id > :after and r.workspaceId = :workspace"
                        + " and r.type = 'periodic_metric' order by r.id", AlertDefine.class)
                .setParameter("after", after).setParameter("workspace", workspace).setMaxResults(PAGE_SIZE + 1).getResultList();
        var items = new ArrayList<Asset>();
        boolean incomplete = false;
        for (var rule : rules.stream().limit(PAGE_SIZE).toList()) {
            var match = alerts.match(rule, workspace, metric);
            if (match == MetricAlertReferences.Match.YES) {
                items.add(new Asset(rule.getId().toString(), rule.getName(), List.of("/expr")));
            }
            incomplete |= match == MetricAlertReferences.Match.UNKNOWN;
        }
        return new Page(items, rules.size() > PAGE_SIZE ? rules.get(PAGE_SIZE - 1).getId() : null, incomplete);
    }
}
