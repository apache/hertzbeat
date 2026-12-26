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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import jakarta.persistence.EntityManager;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.Test;

class MetricCatalogUsageDatabaseTest {
    @Test
    void onlyReportsPeriodicRulesCreatedInTheAuthenticatedWorkspace() {
        var configuration = new Configuration().addAnnotatedClass(AlertDefine.class)
                .setProperty("hibernate.connection.url", "jdbc:h2:mem:catalog-" + UUID.randomUUID())
                .setProperty("hibernate.hbm2ddl.auto", "create-drop");
        try (var factory = configuration.buildSessionFactory(); var em = factory.createEntityManager()) {
            em.getTransaction().begin();
            var current = persist(em, "east", "current", "periodic_metric");
            persist(em, "east", "log", "periodic_log");
            persist(em, "west", "other", "periodic_metric");
            persist(em, null, "unassigned", "periodic_metric");
            em.getTransaction().commit();
            em.clear();
            var matcher = mock(MetricAlertReferences.class);
            when(matcher.match(any(), eq("east"), eq("requests"))).thenReturn(MetricAlertReferences.Match.YES);
            var usage = new MetricCatalogUsage(em, mock(), matcher, mock());
            var found = usage.rules("east", "requests", 0);
            assertEquals(List.of("current"), found.items().stream().map(MetricCatalogUsage.Asset::title).toList());
            assertTrue(usage.rules("east", "requests", current.getId()).items().isEmpty());
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    private AlertDefine persist(EntityManager em, String workspace, String name, String type) {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId(workspace);
        var rule = AlertDefine.builder().workspaceId("east").name(name).type(type).build();
        em.persist(rule);
        return rule;
    }
}
