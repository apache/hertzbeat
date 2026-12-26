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

package org.apache.hertzbeat.manager.controller;

import com.usthe.sureness.util.SurenessContextHolder;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Workspace and source boundary shared by catalog administrative writes. */
final class MetricCatalogAccess {
    private MetricCatalogAccess() { }

    static String owner(String source) {
        String workspace = workspace();
        var subject = SurenessContextHolder.getBindSubject();
        if (subject == null || !subject.hasRole("admin")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "metric_tag_workspace_required");
        }
        if (!"external".equals(source)) {
            throw new IllegalArgumentException("metric_tag_external_only");
        }
        return workspace;
    }

    static String workspace() {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        if (workspace == null || !workspace.equals(AuthTokenRequestContext.currentWorkspaceId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "metric_tag_workspace_required");
        }
        return workspace;
    }
}
