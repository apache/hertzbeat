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

package org.apache.hertzbeat.observability.ingestion.normalization;

import io.opentelemetry.proto.common.v1.KeyValue;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** Migration choices for Datadog receiver spans. A workspace can also opt in future integration names. */
public record IntegrationOverrides(boolean all, Set<Name> selected) {

    public static final IntegrationOverrides NONE = new IntegrationOverrides(false, Set.of());

    public IntegrationOverrides {
        if (selected == null || selected.size() > 1000 || selected.stream().anyMatch(java.util.Objects::isNull)) {
            throw new IllegalArgumentException("otlp_integration_override_selection");
        }
        selected = Collections.unmodifiableSet(new LinkedHashSet<>(selected));
    }

    /** One SDK-reported name on a particular base service across that workspace. */
    public record Name(String baseService, String overrideService) {
        public Name {
            if (!validName(baseService) || !validName(overrideService) || baseService.equals(overrideService)) {
                throw new IllegalArgumentException("otlp_integration_override_name");
            }
        }
    }

    boolean migrates(Name name) {
        return all || selected.contains(name);
    }

    static Name reportedName(String reportedService, boolean datadogReceiver, List<KeyValue> span) {
        if (!integrationSource(string(span, "_dd.svc_src"))) {
            return null;
        }
        String base = string(span, "_dd.base_service");
        String alias = string(span, "service.name");
        if (!validName(base) || !validName(reportedService)) {
            return null;
        }
        if (base.equals(reportedService)) {
            return validName(alias) && !base.equals(alias) ? new Name(base, alias) : null;
        }
        // Older Datadog receivers group spans by their override, including overrides from different bases.
        return datadogReceiver && (alias == null || reportedService.equals(alias)) ? new Name(base, reportedService) : null;
    }

    static boolean integrationSource(String source) {
        return source != null && !source.isBlank() && !source.equals("m") && !source.startsWith("opt.");
    }

    static String string(List<KeyValue> attributes, String key) {
        for (var attribute : attributes) {
            if (key.equals(attribute.getKey())) {
                return attribute.getValue().getStringValue();
            }
        }
        return null;
    }

    private static boolean validName(String value) {
        return value != null && !value.isBlank() && value.length() <= 256;
    }
}
