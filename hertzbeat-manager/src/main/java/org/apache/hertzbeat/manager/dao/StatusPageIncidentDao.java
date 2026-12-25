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

package org.apache.hertzbeat.manager.dao;

import org.apache.hertzbeat.common.entity.manager.StatusPageIncident;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;

/**
 * StatusPageIncident DAO interface.
 */
public interface StatusPageIncidentDao extends JpaRepository<StatusPageIncident, Long>, JpaSpecificationExecutor<StatusPageIncident> {
    /** Public incident summary, without private notes, related components or entity serialization. */
    interface MapIncident {
        Long getId();

        String getName();

        byte getState();

        Long getStartTime();

        Long getEndTime();
    }

    /** Stage known at the end of the investigation window. A later edit must not leak its state into history. */
    String STAGE = """
            case when i.endTime > 0 and i.endTime <= :end then 3
                 when coalesce(i.gmtUpdate,i.gmtCreate) <= :asOf and i.state <> 3 then cast(i.state as integer)
                 when h.state is not null then cast(h.state as integer) else -1 end
            """;
    String INCIDENTS = """
             from StatusPageIncident i join i.components c left join i.contents h on h.timestamp between i.startTime and :end
            """;
    String OVERLAP = """
             and i.startTime <= :end and (i.endTime is null or i.endTime = 0 or i.endTime >= :start)
             and (h.id is null or not exists (select newer.id from StatusPageIncidentContent newer where newer.incidentId=i.id
                 and newer.timestamp <= :end and (newer.timestamp > h.timestamp or (newer.timestamp=h.timestamp and newer.id>h.id))))
            """;

    /** Highest impact per component: resolved, open with unknown stage, monitoring, then investigating or identified. */
    interface ComponentOverlap {
        Long getComponent();

        Integer getSeverity();
    }

    @Query("select c.id as component,max(case (" + STAGE
            + ") when 3 then 0 when 2 then 2 when 0 then 3 when 1 then 3 else 1 end) as severity" + INCIDENTS
            + " where c.id in :components" + OVERLAP + " group by c.id")
    List<ComponentOverlap> overlappingComponents(java.util.Collection<Long> components, long start, long end, java.time.LocalDateTime asOf);

    @Query("select i.id as id,i.name as name," + STAGE + " as state,i.startTime as startTime,"
            + "case when i.endTime > 0 and i.endTime <= :end then i.endTime end as endTime" + INCIDENTS
            + " where c.id=:component" + OVERLAP + " order by i.startTime desc,i.id desc")
    List<MapIncident> overlappingComponent(long component, long start, long end, java.time.LocalDateTime asOf, Pageable limit);

    static java.time.LocalDateTime asOf(long end) {
        return java.time.LocalDateTime.ofInstant(java.time.Instant.ofEpochMilli(end), java.time.ZoneId.systemDefault());
    }
}
