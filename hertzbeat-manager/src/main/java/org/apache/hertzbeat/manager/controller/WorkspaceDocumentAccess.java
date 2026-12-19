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

/** Authenticated workspace and shared-asset write access for private documents. */
final class WorkspaceDocumentAccess {
    private WorkspaceDocumentAccess() {
    }

    static String workspace(boolean writing) {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        var subject = SurenessContextHolder.getBindSubject();
        if (workspace == null || subject == null || subject.getPrincipal() == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        if (writing && !SignalDashboardController.canEditSharedAsset(subject)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return workspace;
    }
}
