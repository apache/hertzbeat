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

package org.apache.hertzbeat.common.constants;

/**
 * Metric Data Field Constants
 */
public interface MetricDataConstants {
    // key in Field
    String TYPE = "type";
    String LABEL = "label";
    String UNIT = "unit";

    // key in Schema metadata
    String ID = "id";
    String TENANT_ID = "tenantId";
    String APP = "app";
    String METRICS = "metrics";
    String LABELS = "labels";
    String ANNOTATIONS = "annotations";
    String PRIORITY = "priority";
    String TIME = "time";
    String CODE = "code";
    String MSG = "msg";
    String INSTANCE_NAME = "instancename";
    String INSTANCE = "instance";

    // Bounded collection execution context propagated with the Arrow schema.
    String COLLECTION_STARTED_AT = "hertzbeat.collection.started_at";

    String COLLECTION_CORRELATION_ID = "hertzbeat.collection.correlation_id";
    String COLLECTION_PHASE = "hertzbeat.collection.phase";
    String COLLECTOR_ID = "hertzbeat.collector.id";
    String ENTITY_ID = "hertzbeat.entity.id";
}
