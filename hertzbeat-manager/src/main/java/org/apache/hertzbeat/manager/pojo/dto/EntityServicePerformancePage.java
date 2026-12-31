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

package org.apache.hertzbeat.manager.pojo.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/** Observed service ranking. Native storage-ranked pages may extend beyond the legacy candidate limit. */
@JsonInclude(JsonInclude.Include.ALWAYS)
public record EntityServicePerformancePage(String state, Integer candidateLimit, Long totalElements,
                                           int pageIndex, int pageSize, String sort, String order,
                                           EntityApmRedView.Window window, String population, String source,
                                           int resolutionSeconds, List<Row> content, java.util.Map<String, Long> signalCounts) {
    public EntityServicePerformancePage(String state, int candidateLimit, Long totalElements, int pageIndex, int pageSize,
                                       String sort, String order, EntityApmRedView.Window window, String population,
                                       String source, int resolutionSeconds, List<Row> content) {
        this(state, candidateLimit, totalElements, pageIndex, pageSize, sort, order, window, population, source,
                resolutionSeconds, content, java.util.Map.of());
    }

    public EntityServicePerformancePage {
        content = List.copyOf(content);
    }

    /** Resource-owned classification and the latest evaluated monitoring evidence. */
    public record Profile(String technology, String team, String application, String health,
                          String healthSource, Long evaluatedAt, Long lastDeploymentAt, String incidentState, Long lastTraceAt,
                          String monitorHealth, String owner) {
    }

    /** Catalog metadata and canonical RED evidence; missing summaries are never zeros. */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Row(EntitySummaryInfo entity, EntityApmRedView.Identity identity,
                      String state, EntityApmRedView.RedSummary summary, List<String> signals, String nodeId,
                      Profile profile, boolean registrationConflict, boolean registrationDetached) {
        public Row(EntitySummaryInfo entity, EntityApmRedView.Identity identity, String state,
                EntityApmRedView.RedSummary summary, List<String> signals, String nodeId, Profile profile, boolean registrationConflict) {
            this(entity, identity, state, summary, signals, nodeId, profile, registrationConflict, false);
        }

        public Row(EntitySummaryInfo entity, EntityApmRedView.Identity identity, String state,
                   EntityApmRedView.RedSummary summary, List<String> signals, String nodeId) {
            this(entity, identity, state, summary, signals, nodeId, null, false);
        }

        public Row(EntitySummaryInfo entity, EntityApmRedView.Identity identity,
                   String state, EntityApmRedView.RedSummary summary) {
            this(entity, identity, state, summary, List.of(), null);
        }
    }
}
