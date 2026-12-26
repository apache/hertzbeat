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

package org.apache.hertzbeat.observability.ingestion.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeTableRetention;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

class GreptimeMetricRetentionTest {
    @Test
    void readsDatabaseAndPhysicalRetention() {
        String db = "'ttl'='2days'\n";
        assertEquals(TimeUnit.DAYS.toNanos(2), GreptimeTableRetention.effective(db, null));
        assertEquals(TimeUnit.DAYS.toNanos(2), GreptimeTableRetention.effective(db, "physical_metric_table= comment=store ttl=3h"));
        assertEquals(TimeUnit.MINUTES.toNanos(90), GreptimeTableRetention.effective(db, "write_buffer_size=32MiB ttl=1h 30m physical_metric_table="));
        assertEquals(Long.MAX_VALUE, GreptimeTableRetention.effective(db, "ttl=forever physical_metric_table="));
        assertEquals(0, GreptimeTableRetention.effective(db, "ttl=instant physical_metric_table="));
        assertEquals(Long.MAX_VALUE, GreptimeTableRetention.effective("", null));
        assertThrows(IllegalArgumentException.class, () -> GreptimeTableRetention.effective("'ttl'='unknown'", null));
    }

    @Test
    void readsCompoundNativeDurationsAndSaturates() {
        assertEquals(TimeUnit.SECONDS.toNanos(31_557_600 + 2_630_016 + 86_400) + 1_002,
                GreptimeTableRetention.effective("'ttl'='1year 1month 1day 1us 2ns'", ""));
        assertEquals(Long.MAX_VALUE, GreptimeTableRetention.effective("'ttl'='9000000000000years'", ""));
    }

    @Test
    @SuppressWarnings("unchecked")
    void failedMetadataReadCanRecoverAndSuccessfulReadsAreReused() {
        ObjectProvider<GreptimeSqlQueryExecutor> providers = mock(ObjectProvider.class);
        var sql = mock(GreptimeSqlQueryExecutor.class);
        when(providers.getObject()).thenThrow(new IllegalStateException()).thenReturn(sql);
        when(sql.executeStrict(anyString())).thenReturn(List.of(Map.of("database_options", "'ttl'='2days'\n", "physical_options", "ttl=2h")));
        var retention = new GreptimeMetricRetention(providers);
        assertThrows(IllegalStateException.class, retention::nanos);
        assertEquals(TimeUnit.HOURS.toNanos(2), retention.nanos());
        assertEquals(TimeUnit.HOURS.toNanos(2), retention.nanos());
        verify(sql).executeStrict(anyString());
    }
}
