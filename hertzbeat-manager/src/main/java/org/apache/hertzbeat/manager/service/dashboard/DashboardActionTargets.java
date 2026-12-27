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

package org.apache.hertzbeat.manager.service.dashboard;

import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Operator-provisioned destinations. Credential aliases refer to server-side environment properties. */
@ConfigurationProperties("hertzbeat.dashboard-actions")
public record DashboardActionTargets(Map<String, List<Target>> workspaces) {

    public DashboardActionTargets {
        workspaces = workspaces == null ? Map.of() : Map.copyOf(workspaces);
    }

    /** A fixed endpoint with a per-workspace method, header and credential policy. */
    public record Target(String url, Set<String> methods, Set<String> headers, Map<String, String> credentials, Set<String> responseFields) {
        public Target {
            URI uri = URI.create(url);
            if (!Set.of("http", "https").contains(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                    || uri.getFragment() != null || uri.getRawQuery() != null) {
                throw new IllegalArgumentException("Invalid dashboard action destination");
            }
            methods = methods == null ? Set.of("GET") : Set.copyOf(methods);
            headers = headers == null ? Set.of() : Set.copyOf(headers);
            credentials = credentials == null ? Map.of() : Map.copyOf(credentials);
            responseFields = responseFields == null ? Set.of() : Set.copyOf(responseFields);
        }
    }

    /** Public configuration for a dashboard editor. */
    public record Choice(String url, Set<String> methods, Set<String> headers, Set<String> credentialRefs) {
    }

    public List<Choice> choices(String workspace) {
        return workspaces.getOrDefault(workspace, List.of()).stream()
                .map(t -> new Choice(t.url(), t.methods(), t.headers(), t.credentials().keySet())).toList();
    }

    Target require(String workspace, String url, String method) {
        return workspaces.getOrDefault(workspace, List.of()).stream()
                .filter(t -> t.url().equals(url) && t.methods().contains(method)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN, "Dashboard action target is not allowed"));
    }
}
