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

package org.apache.hertzbeat.manager.service.logs;

import java.nio.file.Path;
import java.util.List;
import java.util.Objects;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Trusted local source mappings. Telemetry supplies a deployment SHA and frames, never the repository location. */
@ConfigurationProperties("hertzbeat.logs.suspect-commits")
public record LogIssueSourceRepositories(List<Binding> repositories) {
    public LogIssueSourceRepositories {
        repositories = repositories == null ? List.of() : List.copyOf(repositories);
    }

    /** Binds one telemetry source and service to a server-configured local repository. */
    public record Binding(String workspace, String source, String namespace, String service, Path path, String runtimeRoot, String sourceDirectory) {
        public Binding {
            source = source == null ? "external" : source;
        }

        boolean inScope(String owner, String sourceKind) {
            return owner.equals(workspace) && sourceKind.equals(source);
        }

        boolean matchesService(String ns, String name) {
            return Objects.equals(ns, namespace) && name.equals(service);
        }
    }
}
