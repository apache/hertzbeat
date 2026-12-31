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

package org.apache.hertzbeat.manager.service.logs;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.Set;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService.CatalogTarget;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityResolutionService;
import org.apache.hertzbeat.warehouse.repository.GreptimeLogResourceContext;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.LogQuery;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

class LogResourceContextServiceTest {
    private final EntityIdentityQueryService catalog = mock();
    private final EntityIdentityResolutionService normalization = new EntityIdentityResolutionService(null, null, null);
    private final GreptimeLogResourceContext source = mock();
    private final ObjectProvider<GreptimeLogResourceContext> readers = mock();
    private final LogResourceContextService service = new LogResourceContextService(catalog, normalization, readers);
    private final LogQuery query = new LogQuery("owned", "selected", 1000L, 2000L);

    @Test
    void keepsOnlyAnUnambiguousScopedCatalogMatchWhenBrowserStorageFails() {
        when(readers.getIfAvailable()).thenReturn(source);
        var keys = new GreptimeLogResourceContext.Keys("\u2003HOST1\u2003", "unused", "containerA", "session", true, null, null);
        when(source.selected(query)).thenReturn(Optional.of(keys));
        var hit = new CatalogTarget("15", "Managed host");
        when(catalog.findUniqueCatalogTarget("owned", Set.of("host"), "host.id", "\u2003host1\u2003")).thenReturn(hit);
        when(source.browserSession(query, keys)).thenThrow(new IllegalStateException("fixture unavailable"));
        var result = service.read(query);
        assertEquals(hit, result.host());
        assertNull(result.container());
        assertNull(result.browserSession());
        assertTrue(result.sessionUnavailable());
        assertFalse(result.catalogUnavailable());
    }

    @Test
    void absentLogDoesNotReachTheRegistry() {
        when(readers.getIfAvailable()).thenReturn(source);
        when(source.selected(query)).thenReturn(Optional.empty());
        var result = service.read(query);
        assertNull(result.host());
        assertNull(result.container());
        assertNull(result.browserSession());
        verifyNoInteractions(catalog);
    }
}
