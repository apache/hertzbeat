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

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * ObserveEntity database operation.
 */
public interface ObserveEntityDao extends JpaRepository<ObserveEntity, Long>, JpaSpecificationExecutor<ObserveEntity> {

    /** A registered service and one optional OTLP identity attribute. */
    interface ServiceIdentityRow {
        ObserveEntity getService();

        EntityIdentity getAttribute();
    }

    @Query("""
            select e as service, i as attribute from ObserveEntity e
            left join EntityIdentity i on i.entityId = e.id
                and i.identityKey in ('service.name', 'service.namespace', 'deployment.environment.name')
            where e.workspaceId = :workspaceId and e.type = 'service'
                and (e.name in :names or exists (select a.id from EntityIdentity a
                    where a.entityId = e.id and a.identityKey = 'service.name' and a.identityValue in :names))
            order by e.id, i.priority desc, i.id
            """)
    List<ServiceIdentityRow> findServiceCandidates(@Param("workspaceId") String workspaceId,
                                                   @Param("names") Collection<String> names);

    Optional<ObserveEntity> findFirstByTypeAndNamespaceAndName(String type, String namespace, String name);

    Optional<ObserveEntity> findFirstByTypeAndName(String type, String name);

    Optional<ObserveEntity> findFirstByName(String name);

    Optional<ObserveEntity> findFirstByWorkspaceIdAndTypeAndNamespaceAndName(
            String workspaceId, String type, String namespace, String name);

    Optional<ObserveEntity> findFirstByWorkspaceIdAndTypeAndName(String workspaceId, String type, String name);

    Optional<ObserveEntity> findFirstByWorkspaceIdAndName(String workspaceId, String name);

    Optional<ObserveEntity> findFirstByWorkspaceIdAndId(String workspaceId, Long id);

    List<ObserveEntity> findAllByWorkspaceId(String workspaceId, Sort sort);

    List<ObserveEntity> findAllByWorkspaceId(String workspaceId, Pageable pageable);

    List<ObserveEntity> findAllByWorkspaceIdAndIdIn(String workspaceId, Collection<Long> ids);
}
