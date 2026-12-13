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
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignment;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

/** Workspace-bound manual assignments, including intentionally detached identities. */
public interface ServiceAssignmentDao extends JpaRepository<ServiceAssignment, String> {
    List<ServiceAssignment> findByWorkspaceIdAndServiceNameIn(String workspaceId, Collection<String> serviceNames);

    @Modifying
    @Query("""
            update ServiceAssignment a set a.entityId = null, a.revision = a.revision + 1
            where a.workspaceId = :workspace and a.entityId = :entityId
            """)
    void removeTarget(String workspace, long entityId);

    @Query("""
            select e from ObserveEntity e
            where e.workspaceId = :workspace and e.type = 'service'
              and (e.name in :names or exists (select i from EntityIdentity i where i.entityId = e.id
                   and i.identityKey = 'service.name' and i.identityValue in :names))
            """)
    List<ObserveEntity> registrationCandidates(String workspace, Collection<String> names);
}
