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

package org.apache.hertzbeat.startup;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.when;

import java.util.Arrays;
import java.util.List;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.controller.EntityController;
import org.apache.hertzbeat.manager.controller.ServiceAssignmentController;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService.Change;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService.State;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Row;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(classes = HertzBeatApplication.class, webEnvironment = SpringBootTest.WebEnvironment.NONE, properties = {
    "spring.datasource.url=jdbc:h2:mem:assignment_lifecycle;MODE=MYSQL;DB_CLOSE_DELAY=-1",
    "spring.flyway.enabled=true",
    "spring.flyway.locations=classpath:db/migration/h2",
    "spring.jpa.hibernate.ddl-auto=validate",
    "scheduler.server.enabled=false"
})
@TrustedStartup
@ActiveProfiles("test")
class ServiceAssignmentLifecycleTest {

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private EntityController entities;

    @Autowired
    private ServiceAssignmentController assignments;

    @MockitoBean
    private GreptimeServiceObservationRepository observations;

    @AfterEach
    void clearWorkspace() {
        AuthTokenRequestContext.clear();
    }

    @Test
    void deletingAssignedTargetDoesNotDetachOrRematchEitherDeployment() {
        AuthTokenRequestContext.bindWorkspaceId("shop");
        jdbc.update("insert into hzb_installation (id, installation_fingerprint, complete) values (1, 'fixture', true)");
        jdbc.update("""
                insert into hzb_entity(id, workspace_id, entity_type, name, namespace, source, status)
                values (1, 'shop', 'service', 'cart', 'store', 'test', 'active'),
                       (2, 'shop', 'service', 'checkout', 'store', 'test', 'active')
                """);
        var prod = new Row("cart", "store", "prod", List.of("logs"), 0, 0, null, null);
        var dev = new Row("cart", "store", "dev", List.of("traces"), 0, 0, null, null);
        for (var row : List.of(prod, dev)) {
            when(observations.find(new Scope("shop", 10, 20, null, row.environment(), "cart", "store"), 1, 0))
                    .thenReturn(List.of(row));
        }
        when(observations.find(new Scope("shop", 10, 20, null, null, null, null), 3, 0)).thenReturn(List.of(prod, dev));

        checkBoth(new State("automatic", null, null), 1L);
        change("assigned", 2L, null);
        checkBoth(new State("assigned", 2L, 0L), 2L);
        entities.deleteEntity(2L);
        assertEquals(0, jdbc.queryForObject("select count(*) from hzb_entity where id=2", Integer.class));
        checkBoth(new State("missing", null, 1L), null);
        assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> change("assigned", 1L, 0L)).getStatusCode());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(ResponseStatusException.class,
                () -> change("missing", null, 1L)).getStatusCode());
        change("automatic", null, 1L);
        checkBoth(new State("automatic", null, 2L), 1L);
        change("detached", null, 2L);
        checkBoth(new State("detached", null, 3L), null);
        change("automatic", null, 3L);
        checkBoth(new State("automatic", null, 4L), 1L);
    }

    private void change(String mode, Long target, Long revision) {
        assignments.change(new Change(10, 20, "cart", "store", "prod", mode, target, revision));
    }

    private void checkBoth(State expected, Long effective) {
        for (String environment : List.of("prod", "dev")) {
            assertEquals(expected, assignments.read(10, 20, "cart", "store", environment).getData());
        }
        var page = assignments.list(10, 20, null, 0, 2).getData();
        assertFalse(page.hasMore());
        assertEquals(Arrays.asList(effective, effective), page.services().stream().map(entry -> entry.entityId()).toList());
    }
}
