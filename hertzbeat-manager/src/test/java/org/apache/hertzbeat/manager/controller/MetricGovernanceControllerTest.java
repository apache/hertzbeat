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
import static org.mockito.Mockito.when;

import com.usthe.sureness.subject.support.SurenessSubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.service.metrics.MetricGovernanceConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class MetricGovernanceControllerTest {
    @Test
    void memberReadsSettingAsDataButCannotApply() {
        var governance = mock(MetricGovernanceConfiguration.class);
        var controller = new MetricGovernanceController(governance, mock());
        when(governance.percentiles("w", "external", "metric")).thenReturn("disable");
        SurenessContextHolder.bindSubject(new SurenessSubjectSum.Builder().setPrincipal("reader").setRoles(List.of("user")).build());
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("w");
        AuthTokenRequestContext.bindWorkspaceId("w");
        try {
            assertEquals("disable", controller.percentiles("metric", "external").getData());
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                    () -> controller.apply(null, "external")).getStatusCode());
            AuthTokenRequestContext.bindWorkspaceId("other");
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                    () -> controller.percentiles("metric", "external")).getStatusCode());
        } finally {
            AuthTokenRequestContext.clear();
            SurenessContextHolder.unbindSubject();
        }
    }
}
