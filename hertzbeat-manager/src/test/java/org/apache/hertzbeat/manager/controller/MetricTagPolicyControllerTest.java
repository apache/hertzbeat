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
import java.util.List;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.service.metrics.MetricTagConfiguration;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class MetricTagPolicyControllerTest {

    @Test
    void ordinaryWorkspaceMemberCannotManageTagPolicies() {
        var tags = mock(MetricTagConfiguration.class);
        var admission = mock(ObservabilityQueryAdmissionService.class);
        var controller = new MetricTagPolicyController(tags, admission);
        var member = new SurenessSubjectSum.Builder().setPrincipal("operator").setRoles(List.of("user")).build();
        SurenessContextHolder.bindSubject(member);
        AuthTokenRequestContext.bindWorkspaceId("test");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("test");
        try {
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                    () -> controller.estimate(null, "external")).getStatusCode());
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                    () -> controller.apply(null, "external")).getStatusCode());
            verifyNoInteractions(tags, admission);
        } finally {
            AuthTokenRequestContext.clear();
            SurenessContextHolder.unbindSubject();
        }
    }
}
