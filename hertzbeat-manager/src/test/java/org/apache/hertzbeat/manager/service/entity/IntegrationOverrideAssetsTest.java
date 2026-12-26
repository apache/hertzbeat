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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.CALLS_REAL_METHODS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.SignalDashboardEntity;
import org.apache.hertzbeat.manager.dao.EntityMonitorBindDao;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.apache.hertzbeat.observability.ingestion.normalization.IntegrationOverrides.Name;
import org.apache.hertzbeat.observability.traces.service.impl.EntityTraceQueryServiceImpl;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.SliceImpl;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class IntegrationOverrideAssetsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void readsOnlyVisibleCurrentDashboardDocumentsAcrossPages() {
        try (var factory = new Configuration().addAnnotatedClass(SignalDashboardEntity.class)
                .setProperty("hibernate.connection.url", "jdbc:h2:mem:")
                .setProperty("hibernate.hbm2ddl.auto", "create-drop").buildSessionFactory();
             var session = factory.openSession()) {
            var dashboards = new JpaRepositoryFactory(session).getRepository(SignalDashboardDao.class);
            var transaction = session.beginTransaction();
            var shared = document(query("checkout", "service.name=sqlite"));
            session.persist(board("shared", "home", shared, "[]"));
            session.persist(board("unowned", null, shared, "[]"));
            session.persist(board("foreign", "sibling", shared, "[]"));
            for (int i = 0; i < 32; i++) {
                session.persist(board("other-" + i, "home", document(query("other", "service.name=sqlite")), "[]"));
            }
            session.persist(board("unsupported", "home", null, widgets("/trace/manage?serviceName=checkout", "")));
            var unknown = board("other-version", "home", shared, "[]");
            unknown.setVersion("future");
            session.persist(unknown);
            var variable = document(query("${serviceName}", "service.name=sqlite")).deepCopy();
            ((tools.jackson.databind.node.ObjectNode) variable.path("spec")).set("variables", JSON.valueToTree(List.of(Map.of(
                    "kind", "ListVariable", "spec", Map.of("name", "serviceName", "defaultValue", "other", "plugin",
                            Map.of("kind", "StaticListVariable", "spec", Map.of("values", List.of("other"))))))));
            session.persist(board("closed-list", "home", variable, "[]"));
            session.persist(board("broken-and-valid", "home", document(query("checkout", "unparsed"),
                    query("checkout", "service.name != checkout")), "[]"));
            transaction.commit();
            var assets = new IntegrationOverrideAssets(mock(ObservedServiceRegistry.class), mock(EntityMonitorBindDao.class),
                    dashboards, mock(EntityTraceQueryServiceImpl.class, CALLS_REAL_METHODS), JSON);
            var boards = assets.inspect("home", new Name("checkout", "sqlite")).dashboards();
            assertEquals(Set.of(new IntegrationOverrideAssets.Board("shared", "shared", true),
                    new IntegrationOverrideAssets.Board("broken-and-valid", "broken-and-valid", true)), Set.copyOf(boards));
            assertEquals(2, boards.size());
        }
    }

    private static SignalDashboardEntity board(String key, String workspace, JsonNode document, String widgets) {
        return SignalDashboardEntity.builder().workspaceId(workspace).dashboardKey(key).title(key).creator("test").layout("[]")
                .version(document == null ? "v1" : "hertzbeat-perses-v1").widgets(widgets)
                .document(document == null ? null : document.toString()).build();
    }

    @Test
    void resourceServiceLimitsDashboardImpact() {
        var dashboards = mock(SignalDashboardDao.class);
        String attr = "service.name=sqlite";
        var excluded = board("excluded", "home", document(query("checkout", attr, "service.name IN (other,billing)")), "[]");
        var allowed = board("allowed", "home", document(query("checkout", attr, "service.name IN (CHECKOUT,billing) and zone=west")), "[]");
        var alias = board("alias", "home", document(query("sqlite", "", "service.name != sqlite")), "[]");
        var widget = board("widget", "home", null, widgets("/trace/manage?serviceName=checkout"
                + "&attributeFilter=service.name%3Dsqlite&resourceFilter=service.name%20NOT%20IN%20%28checkout%29", ""));
        when(dashboards.findVisible("home", PageRequest.of(0, 32))).thenReturn(new SliceImpl<>(List.of(excluded, allowed, alias, widget)));
        var assets = new IntegrationOverrideAssets(mock(ObservedServiceRegistry.class), mock(EntityMonitorBindDao.class),
                dashboards, mock(EntityTraceQueryServiceImpl.class, CALLS_REAL_METHODS), JSON);
        assertEquals(List.of(new IntegrationOverrideAssets.Board("allowed", "allowed", true)),
                assets.inspect("home", new Name("checkout", "sqlite")).dashboards());
    }

    private static String widgets(String route, String snapshot) {
        return JSON.writeValueAsString(List.of(Map.of("id", "p", "title", "Trace", "signal", "traces", "route", route,
                "querySnapshot", snapshot)));
    }

    private static JsonNode document(JsonNode... queries) {
        return JSON.valueToTree(Map.of("spec", Map.of("panels", Map.of("traces", Map.of("spec", Map.of("queries", List.of(queries)))))));
    }

    private static JsonNode query(String service, String filter) {
        return query(service, filter, "");
    }

    private static JsonNode query(String service, String filter, String resourceFilter) {
        return JSON.valueToTree(Map.of("spec", Map.of("plugin", Map.of("spec", Map.of("version", 1, "query", Map.of(
                "signal", "traces", "queryKind", "table", "context", Map.of("serviceName", service),
                "attributeFilter", filter, "resourceFilter", resourceFilter))))));
    }
}
