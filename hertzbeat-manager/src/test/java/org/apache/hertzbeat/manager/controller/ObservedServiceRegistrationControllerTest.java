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

package org.apache.hertzbeat.manager.controller;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.usthe.sureness.matcher.util.TirePathTree;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.List;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistrationService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ObservedServiceRegistrationControllerTest {
    private final ObservedServiceRegistrationService service = mock(ObservedServiceRegistrationService.class);
    private final ObservedServiceRegistrationController controller = new ObservedServiceRegistrationController(service);

    @AfterEach
    void clearContext() {
        SurenessContextHolder.clear();
    }

    @Test
    void registrationRequiresAdminEvenIfTheEntityPolicyIsBroader() {
        SurenessContextHolder.clear();
        assertForbidden();
        var subject = mock(SubjectSum.class);
        SurenessContextHolder.bindSubject(subject);
        when(subject.hasRole("user")).thenReturn(true);
        assertForbidden();
        when(subject.hasRole("admin")).thenReturn(true);
        assertDoesNotThrow(controller::requireAdmin);
        verifyNoInteractions(service);
    }

    private void assertForbidden() {
        var failure = assertThrows(ResponseStatusException.class, controller::requireAdmin);
        assertEquals(HttpStatus.FORBIDDEN, failure.getStatusCode());
    }

    @Test
    void shippedRoleTreesGiveRegistrationPrecedenceOverEntityWrites() throws Exception {
        Path root = Path.of("").toAbsolutePath().getParent();
        for (String config : List.of(
                "hertzbeat-e2e/hertzbeat-observability-e2e/src/test/resources/sureness.yml",
                "hertzbeat-manager/src/test/resources/sureness.yml",
                "hertzbeat-startup/src/main/resources/sureness.yml",
                "script/docker-compose/hertzbeat-mysql-iotdb/conf/sureness.yml",
                "script/docker-compose/hertzbeat-mysql-tdengine/conf/sureness.yml",
                "script/docker-compose/hertzbeat-mysql-victoria-metrics/conf/sureness.yml",
                "script/docker-compose/hertzbeat-postgresql-greptimedb/conf/sureness.yml",
                "script/docker-compose/hertzbeat-postgresql-victoria-metrics/conf/sureness.yml",
                "script/sureness.yml")) {
            var rules = new LinkedHashSet<String>();
            for (String line : Files.readAllLines(root.resolve(config))) {
                if (line.strip().startsWith("- /api/entities") && line.contains("===post===")) {
                    rules.add(line.strip().substring(2));
                }
            }
            TirePathTree tree = new TirePathTree();
            tree.buildTree(rules);
            for (String action : List.of("preview", "apply")) {
                String uri = "/api/entities/services/observations/register/" + action + "===post";
                assertEquals("[admin]", tree.searchPathFilterRoles(uri), config + " " + action);
            }
        }
    }
}
