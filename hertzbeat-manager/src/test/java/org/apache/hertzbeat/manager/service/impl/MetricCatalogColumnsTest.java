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

package org.apache.hertzbeat.manager.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.manager.MonitorMetricLayoutEntity;
import org.apache.hertzbeat.manager.dao.MonitorMetricLayoutDao;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

/** Account-owned catalog layout validation and persistence. */
class MetricCatalogColumnsTest {

    @Test
    void readsSavedOrderFromTheSameUserAndWorkspace() {
        var dao = mock(MonitorMetricLayoutDao.class);
        var service = new MetricCatalogColumns(dao);
        var layout = new MetricCatalogColumns.Layout(List.of("description", "metricName"), Map.of("description", 240));
        var saved = service.save("alice", "west", new MetricCatalogColumns.Document(null, layout));
        var row = ArgumentCaptor.forClass(MonitorMetricLayoutEntity.class);
        verify(dao).saveAndFlush(row.capture());
        when(dao.findByCreatorAndApplication("alice", row.getValue().getApplication())).thenReturn(Optional.of(row.getValue()));
        assertEquals(saved, service.get("alice", "west"));
        assertNull(service.get("bob", "west"));
        assertNull(service.get("alice", "east"));
    }

    @Test
    void rejectsLayoutsThatCannotRepresentTheCatalog() {
        assertThrows(IllegalArgumentException.class, () -> new MetricCatalogColumns.Layout(List.of("source"), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new MetricCatalogColumns.Layout(List.of("metricName", "metricName"), Map.of()));
        assertThrows(IllegalArgumentException.class, () -> new MetricCatalogColumns.Layout(List.of("metricName"), Map.of("unknown", 128)));
        assertThrows(IllegalArgumentException.class, () -> new MetricCatalogColumns.Layout(List.of("metricName"), Map.of("source", 2001)));
    }
}
