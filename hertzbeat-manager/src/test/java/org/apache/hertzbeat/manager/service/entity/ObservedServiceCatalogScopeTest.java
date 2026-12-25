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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.springframework.web.server.ResponseStatusException;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope.Selection;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ObservedServiceCatalogScopeTest {
    private EntityWorkspaceAccessService access;
    private ObservedServiceCatalog catalog;

    @BeforeEach
    void setUp() {
        access = mock(EntityWorkspaceAccessService.class);
        when(access.currentRequestWorkspaceId()).thenReturn("team-a");
        catalog = new ObservedServiceCatalog(access, null, null, null, null, null, null, null, null);
    }

    @Test
    void keepsLogicalAndDeploymentIdentitySemanticsExplicit() {
        var logical = catalog.scope(1_000, 61_000, null, "stage", "checkout", "shop", "logical");
        var deployment = catalog.serviceScope(1_000, 61_000, "checkout", null, null);
        var deploymentByDefault = catalog.scope(1_000, 61_000, null, null, "checkout", null);

        assertEquals(Selection.LOGICAL, logical.selection());
        assertEquals("stage", logical.environment());
        assertEquals(Selection.DEPLOYMENT, deployment.selection());
        assertEquals(Selection.DEPLOYMENT, deploymentByDefault.selection());
        assertNull(deployment.environment());
        assertNull(deployment.exactNamespace());
    }

    @Test
    void rejectsUnknownSelectionValuesInsteadOfSilentlyChangingScope() {
        assertThrows(ResponseStatusException.class,
                () -> catalog.scope(1_000, 61_000, null, null, "checkout", "shop", "inferred"));
    }
}
