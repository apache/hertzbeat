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

package org.apache.hertzbeat.observability.metrics.inventory;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.observability.model.EntityCanonicalIdentityRegistry;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;

/** Queryable dimensions of one workspace's named external metric. */
public record MetricTagPolicy(String mode, List<String> tags) {
    private static final Pattern LABEL = Pattern.compile("[A-Za-z_][A-Za-z0-9_]{0,127}");
    private static final Set<String> IDENTITY = EntityCanonicalIdentityRegistry.CANONICAL_OTEL_RESOURCE_KEYS.stream()
            .map(key -> key.replace('.', '_')).collect(Collectors.toUnmodifiableSet());
    private static final Set<String> REQUIRED = Set.of("le", "quantile", "operation_name", "http_route", "workspace_id",
            "job", "instance", "otel_scope_name", "otel_scope_version", "otel_scope_schema_url");
    public static final MetricTagPolicy ALL = new MetricTagPolicy("all", List.of());

    public MetricTagPolicy {
        if (mode == null || !Set.of("all", "include", "exclude").contains(mode) || tags == null || tags.size() > 128
                || ("all".equals(mode) && !tags.isEmpty()) || tags.stream().anyMatch(tag -> tag == null || !editable(tag))
                || new HashSet<>(tags).size() != tags.size()) {
            throw new IllegalArgumentException("metric_tag_policy_invalid");
        }
        if ("exclude".equals(mode) && tags.isEmpty()) {
            mode = "all";
        }
        tags = tags.stream().sorted().toList();
    }

    public static boolean editable(String tag) {
        return LABEL.matcher(tag).matches() && !tag.startsWith("__") && !tag.startsWith("hertzbeat_")
                && !REQUIRED.contains(tag) && !IDENTITY.contains(tag);
    }

    public boolean allows(String tag) {
        return "all".equals(mode) || !editable(tag) || ("include".equals(mode) == tags.contains(tag));
    }

    /** Operates on the ordinary reader's canonical matchers, including every alternative. */
    public void requireQueryable(List<List<String>> branches, String group) {
        if (this.equals(ALL)) {
            return;
        }
        boolean excluded = branches.stream().flatMap(List::stream)
                .map(matcher -> matcher.split("[=!]", 2)[0]).anyMatch(tag -> !allows(tag));
        if (excluded || (group != null && List.of(group.split(",")).stream().anyMatch(tag -> !allows(tag.trim())))) {
            throw new ObservabilityQueryRequestException();
        }
    }

    /** The installed manager resolves metadata for the authenticated external source. */
    public interface Source {
        MetricTagPolicy current(String workspace, String metric);
    }
}
