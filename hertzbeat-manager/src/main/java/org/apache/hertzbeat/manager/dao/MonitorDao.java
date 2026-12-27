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

import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.manager.pojo.dto.AppCount;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

/**
 * AuthResources database operation
 */
public interface MonitorDao extends JpaRepository<Monitor, Long>, JpaSpecificationExecutor<Monitor> {

    /**
     * Delete monitor based on monitor ID list
     * @param monitorIds Monitoring ID List
     */
    void deleteAllByIdIn(Set<Long> monitorIds);

    /**
     * Query monitoring based on monitoring ID list
     * @param monitorIds Monitoring ID List
     * @return Monitor List
     */
    List<Monitor> findMonitorsByIdIn(Set<Long> monitorIds);

    /**
     * Query monitoring by monitoring type
     * @param app Monitor Type
     * @return Monitor List
     */
    List<Monitor> findMonitorsByAppEquals(String app);

    /**
     * Querying Monitoring of Sent Collection Tasks
     * @param status Monitor Status
     * @return Monitor List
     */
    List<Monitor> findMonitorsByStatusNotInAndJobIdNotNull(List<Byte> status);

    /**
     * Query monitoring by monitoring name
     * @param workspace workspace owner
     * @param name monitoring name
     * @return monitoring list
     */
    Optional<Monitor> findByWorkspaceIdAndName(String workspace, String name);

    Optional<Monitor> findByWorkspaceIdAndId(String workspace, Long id);

    boolean existsByWorkspaceIdAndId(String workspace, Long id);

    List<Monitor> findByWorkspaceIdAndApp(String workspace, String app);

    List<Monitor> findByWorkspaceIdAndIdIn(String workspace, Set<Long> ids);

    long countByWorkspaceIdAndIdIn(String workspace, Set<Long> ids);

    @Query("select m.id from Monitor m where m.workspaceId = :workspace")
    List<Long> findIdsByWorkspaceId(String workspace);

    /**
     * Query the monitoring category - the number of monitoring corresponding to the status
     * @return Monitoring Category-Status and Monitoring Quantity Mapping
     */
    @Query("select new org.apache.hertzbeat.manager.pojo.dto.AppCount(mo.app, mo.status, COUNT(mo.id)) "
            + "from Monitor mo where mo.workspaceId = :workspace group by mo.app, mo.status")
    List<AppCount> findAppsStatusCount(String workspace);

    List<Monitor> findByWorkspaceIdAndIdGreaterThanOrderByIdAsc(String workspace, long after, Pageable limit);

    Optional<Monitor> findFirstByOrderByGmtUpdateDesc();

    @Query("""
            select m from Monitor m where m.workspaceId = :workspace
              and (:app is null or m.app = :app)
              and (lower(m.name) like lower(concat('%', :search, '%')) or lower(m.instance) like lower(concat('%', :search, '%')))
            order by m.name, m.id
            """)
    List<Monitor> searchDashboardMonitors(String workspace, String app, String search, Pageable pageable);

    /**
     * Update the status of the specified monitor
     * @param workspace workspace owner
     * @param id     Monitor ID
     * @param status  Monitor Status
     * @return number of updated monitors
     */
    @Modifying(clearAutomatically = true)
    @Query("update Monitor set status = :status where workspaceId = :workspace and id = :id")
    int updateMonitorStatus(String workspace, Long id, byte status);
}
