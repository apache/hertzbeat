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

package org.apache.hertzbeat.warehouse.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.List;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact.Filters;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class GreptimeFrontendImpactTest {
    @Test
    void emptyCurrentAndPreviousPeriodsReportUnknownIdentityLatencyAndConversion() {
        var result = new GreptimeFrontendImpact(mock()).read(new Scope("tenant", 20, 30, null, "prod", "api", null));
        var data = JsonMapper.builder().build().valueToTree(result);
        assertEquals("NO_BACKEND_DATA", data.get("status").asString());
        assertTrue(data.path("accounts").path("distinct").isNull());
        assertTrue(data.path("frontendP95Ms").isNull());
        assertTrue(data.path("conversion").path("rate").isNull());
        assertTrue(data.path("conversion").path("averageJourneyRate").isNull());
        assertEquals(10, data.path("previous").path("start").asLong());
        assertEquals(20, data.path("previous").path("end").asLong());
    }

    @Test
    void priorIntervalBeforeEpochIsUnavailableAndAnUnscopedReadIsRejected() {
        var executor = mock(GreptimeSqlQueryExecutor.class);
        var source = new GreptimeFrontendImpact(executor);
        assertThrows(IllegalArgumentException.class, () -> source.read(new Scope("  ", 10, 20, null, null, "api", null)));
        assertThrows(IllegalArgumentException.class, () -> source.read(new Scope("t", 20, 20, null, null, "api", null)));
        verifyNoInteractions(executor);
        assertNull(source.read(new Scope("tenant", 10, 30, null, null, "api", null)).previous());
    }

    @Test
    void labelBoundCountsUnicodeCodePointsAndExcludesNonPrintableAndUrlValues() {
        String emoji = "\ud83d\udecd";
        String journey = emoji.repeat(128);
        assertEquals(journey, new Filters(journey, null, null).journey());
        assertThrows(IllegalArgumentException.class, () -> new Filters(journey + "x", null, null));
        for (String invalid : List.of("a\nb", "a\u202eb", " private", "trailing ", "https://host/path", "//host")) {
            assertThrows(IllegalArgumentException.class, () -> new Filters(invalid, null, null));
        }
        for (String invalid : List.of("path", "//host/private", "/order?uid=x", "/order#uid", "/\\host")) {
            assertThrows(IllegalArgumentException.class, () -> new Filters(null, null, invalid));
        }
        String route = "/\u5546\u54c1/:product";
        assertEquals(route, new Filters(null, null, route).view());
    }
}
