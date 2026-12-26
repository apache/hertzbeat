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

package org.apache.hertzbeat.manager.service.entity;

import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.springframework.util.StringUtils;

/** Workspace boundary for monitor requests and explicitly scoped manager workers. */
public final class MonitorWorkspace {

    private MonitorWorkspace() {
    }

    public static String current() {
        String workspace = AuthTokenRequestContext.monitorCreationWorkspace();
        if (!StringUtils.hasText(workspace)) {
            throw new IllegalArgumentException("Monitor workspace required");
        }
        return workspace;
    }

    /** Check the entire expanded set before changing status, cancelling jobs or removing any records. */
    static List<Monitor> requireAll(MonitorDao monitors, Set<Long> ids) {
        List<Monitor> owned = monitors.findByWorkspaceIdAndIdIn(current(), ids);
        if (owned.size() != ids.size()) {
            throw new IllegalArgumentException("Monitor not found");
        }
        return owned;
    }

    /** Use only a captured request scope or the persisted owner of a discovery job. */
    public static void runAsWorker(String workspace, Runnable work) {
        if (!StringUtils.hasText(workspace)) {
            throw new IllegalArgumentException("Monitor workspace required");
        }
        String previous = AuthTokenRequestContext.currentWorkspaceId();
        String authenticated = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        try {
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId(null);
            AuthTokenRequestContext.bindWorkspaceId(workspace);
            work.run();
        } finally {
            AuthTokenRequestContext.bindWorkspaceId(previous);
            AuthTokenRequestContext.bindAuthenticatedWorkspaceId(authenticated);
        }
    }
}
