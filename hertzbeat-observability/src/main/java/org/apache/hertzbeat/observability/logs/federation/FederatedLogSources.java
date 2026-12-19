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

package org.apache.hertzbeat.observability.logs.federation;

import java.net.URI;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Deployment grants attach a read-only view and its producer identity domain to one workspace. */
@ConfigurationProperties("hertzbeat.logs.federation")
public record FederatedLogSources(List<Source> sources) {
    private static final String NAME = "[A-Za-z0-9][A-Za-z0-9_.-]{0,63}";
    private static final String TABLE = "[A-Za-z_][A-Za-z_0-9]{0,127}\\.[A-Za-z_][A-Za-z_0-9]{0,127}";

    public FederatedLogSources {
        sources = sources == null ? List.of() : List.copyOf(sources);
        var grants = new HashSet<List<String>>();
        for (Source source : sources) {
            if (!grants.add(List.of(source.workspace(), source.id()))) {
                throw new IllegalArgumentException("Duplicate federated log source in workspace");
            }
        }
    }

    Map<String, Source> allowed(String workspace) {
        return sources.stream().filter(s -> s.workspace().equals(workspace))
                .collect(Collectors.toUnmodifiableMap(Source::id, Function.identity()));
    }

    /** A workspace grant for one external table and its read-only connection. */
    public record Source(String id, String workspace, String domain, URI endpoint, String table, String username, String password) {
        public Source {
            if (id == null || !id.matches(NAME) || workspace == null || workspace.isBlank() || domain == null || !domain.matches(NAME)
                    || table == null || !table.matches(TABLE) || username == null || username.isBlank() || username.contains(":")
                    || password == null || password.isEmpty() || !validEndpoint(endpoint)) {
                throw new IllegalArgumentException("Invalid federated ClickHouse source configuration");
            }
        }

        @Override
        public String toString() {
            return "ClickHouse log source " + id;
        }

        private static boolean validEndpoint(URI uri) {
            if (uri == null || uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null
                    || !(uri.getPath().isEmpty() || uri.getPath().equals("/"))) {
                return false;
            }
            return "https".equalsIgnoreCase(uri.getScheme()) || ("http".equalsIgnoreCase(uri.getScheme())
                    && Set.of("127.0.0.1", "[::1]", "localhost").contains(uri.getHost()));
        }
    }
}
