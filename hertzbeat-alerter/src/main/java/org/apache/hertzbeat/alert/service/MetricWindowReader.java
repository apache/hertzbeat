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

package org.apache.hertzbeat.alert.service;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;

/** Re-evaluates a bounded graph read through its native provider for the rule's trusted workspace. */
public interface MetricWindowReader {
    String DATASOURCE = "metric_window";

    String ROLLUP_PROVIDER = "greptime-sql";

    static boolean supports(String provider) {
        return ROLLUP_PROVIDER.equals(provider) || WarehouseConstants.GREPTIME_PROMQL.equals(provider);
    }

    void validate(String expression, String provider);

    List<Map<String, Object>> read(String workspace, String expression, String provider);

    /** Scheduled evaluation may retain native group identity for alert persistence and recovery. */
    default List<Map<String, Object>> readScheduled(String workspace, String expression, String provider) {
        return read(workspace, expression, provider);
    }
}
