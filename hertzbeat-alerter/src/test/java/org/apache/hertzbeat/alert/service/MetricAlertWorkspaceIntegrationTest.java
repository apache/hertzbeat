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

package org.apache.hertzbeat.alert.service;

import java.util.List;
import org.apache.hertzbeat.alert.dao.AlertDefineDao;
import org.apache.hertzbeat.alert.service.impl.AlertDefineServiceImpl;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.context.annotation.Configuration;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.persistence.autoconfigure.EntityScan;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Verifies the destination list applies workspace ownership before filtering and pagination. */
@DataJpaTest(properties = {"spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false"})
@ContextConfiguration(classes = MetricAlertWorkspaceIntegrationTest.Config.class)
class MetricAlertWorkspaceIntegrationTest {
    @TestComponent
    @Configuration(proxyBeanMethods = false)
    @EntityScan(basePackages = "org.apache.hertzbeat.common.entity")
    @EnableJpaRepositories(basePackageClasses = AlertDefineDao.class)
    static class Config {
    }

    @Autowired
    private AlertDefineDao definitions;

    @Test
    void listsOwnedRuleForEachWorkspace() {
        try {
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId("catalog-east");
            Long east = definitions.saveAndFlush(AlertDefine.builder().name("east-queue").build()).getId();
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId("catalog-west");
            Long west = definitions.saveAndFlush(AlertDefine.builder().name("west-queue").build()).getId();
            var ids = List.of(east, west);
            assertWorkspacePage(ids, west);
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId("catalog-east");
            assertWorkspacePage(ids, east);
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    private void assertWorkspacePage(List<Long> ids, long expected) {
        var rules = new AlertDefineServiceImpl(List.of(), null);
        ReflectionTestUtils.setField(rules, "alertDefineDao", definitions);
        var page = rules.getAlertDefines(ids, null, "id", "asc", 0, 1);
        assertEquals(1, page.getTotalElements());
        assertEquals(expected, page.getContent().getFirst().getId());
    }
}
