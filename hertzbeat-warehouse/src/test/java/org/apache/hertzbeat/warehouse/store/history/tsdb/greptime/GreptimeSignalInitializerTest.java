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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeDbVersion;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.junit.jupiter.api.Test;

class GreptimeSignalInitializerTest {
    private final GreptimeSqlQueryExecutor executor = mock(GreptimeSqlQueryExecutor.class);
    private final GreptimeSignalInitializer initializer = new GreptimeSignalInitializer(executor);

    @Test
    void requiresSupportedRuntimeEvenOnEmptyDatabase() {
        when(executor.executeStrict(GreptimeDbVersion.QUERY)).thenReturn(List.of(Map.of("server_version", "1.1.4")));
        assertThatThrownBy(initializer::initialize).hasMessageContaining("1.3.1");
        verify(executor, never()).execute(anyString());
    }

    @Test
    void rejectsIncompatibleTableBeforeWriting() {
        when(executor.discoverTables()).thenReturn(List.of(Map.of("Tables", WarehouseConstants.LOG_TABLE_NAME)));
        when(executor.executeStrict(GreptimeDbVersion.QUERY)).thenReturn(List.of(Map.of("server_version", "1.3.1")));
        when(executor.executeStrict("SHOW CREATE TABLE " + WarehouseConstants.LOG_TABLE_NAME))
                .thenReturn(List.of(Map.of("Create Table", "CREATE TABLE unrelated (id INT)")));
        assertThatThrownBy(initializer::initialize).hasMessageContaining("greptime_log_v1");
        verify(executor, never()).execute(anyString());
    }
}
