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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.usthe.sureness.subject.support.SurenessSubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.service.impl.WorkspaceIncidentService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

/** Verifies that private incident reads and declarations use authenticated identity. */
class WorkspaceIncidentControllerTest {
    private final WorkspaceIncidentService incidents = mock(WorkspaceIncidentService.class);
    private final WorkspaceIncidentController controller = new WorkspaceIncidentController(incidents);

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
        SurenessContextHolder.unbindSubject();
    }

    @Test
    void untrustedHeaderCannotReadAnIncident() {
        AuthTokenRequestContext.bindWorkspaceId("other");
        assertEquals(401, assertThrows(ResponseStatusException.class, () -> controller.list(0)).getStatusCode().value());
        verifyNoInteractions(incidents);
    }

    @Test
    void guestCannotReadOrDeclareMetricEvidence() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("owned");
        SurenessContextHolder.bindSubject(new SurenessSubjectSum.Builder().setPrincipal("reader").setRoles(List.of("guest")).build());
        var key = UUID.randomUUID();
        assertEquals(403, assertThrows(ResponseStatusException.class, () -> controller.get(key)).getStatusCode().value());
        verifyNoInteractions(incidents);
        assertEquals(403, assertThrows(ResponseStatusException.class, () -> controller.declare(key, null)).getStatusCode().value());
    }

    @Test
    void forgedOwnerInDeclarationIsRejected() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("owned");
        SurenessContextHolder.bindSubject(new SurenessSubjectSum.Builder().setPrincipal("writer").setRoles(List.of("admin")).build());
        var body = new ByteArrayInputStream("""
                {"workspace":"other","title":"Order failures","severity":"SEV2","signal":{}}
                """.getBytes(StandardCharsets.UTF_8));
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> controller.declare(UUID.randomUUID(), body)).getStatusCode().value());
        verifyNoInteractions(incidents);
    }
}
