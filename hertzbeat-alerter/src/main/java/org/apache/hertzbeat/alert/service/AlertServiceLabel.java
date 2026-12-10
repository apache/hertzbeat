/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.alert.service;

import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;

/** The resource attribute and Prometheus label spellings identify the same service dimension. */
public enum AlertServiceLabel {
    NAME("service.name", 256, "service", "serviceName", "job", "instance"),
    NAMESPACE("service.namespace", 256, "serviceNamespace"),
    ENVIRONMENT("deployment.environment.name", 128, "environment", "deployment.environment");

    private final List<String> exactKeys;
    private final int maximumLength;
    private final List<String> legacyKeys;

    AlertServiceLabel(String attribute, int maximumLength, String... legacyKeys) {
        this.exactKeys = List.of(attribute, attribute.replace('.', '_'));
        this.maximumLength = maximumLength;
        this.legacyKeys = List.of(legacyKeys);
    }

    /** Returns null for a missing dimension and rejects malformed or contradictory evidence. */
    @SafeVarargs
    public final String resolve(Map<String, String>... labelSets) {
        String resolved = null;
        for (Map<String, String> labels : labelSets) {
            if (labels == null) {
                continue;
            }
            for (String key : exactKeys) {
                String raw = labels.get(key);
                if (raw == null) {
                    continue;
                }
                String value = raw.trim();
                if (value.isBlank() || value.length() > maximumLength || raw.codePoints().anyMatch(Character::isISOControl)
                        || (resolved != null && !resolved.equals(value))) {
                    throw new IllegalArgumentException("Invalid alert service label: " + key);
                }
                resolved = value;
            }
        }
        return resolved;
    }

    /** Legacy labels remain searchable on groups that carry no exact service label. */
    public boolean matches(GroupAlert group, String requested) {
        if (requested == null) {
            return true;
        }
        try {
            String exact = resolve(group.getCommonLabels(), group.getGroupLabels());
            if (exact != null) {
                return requested.equals(exact);
            }
        } catch (IllegalArgumentException exception) {
            return false;
        }
        return matchesLegacy(group.getCommonLabels(), requested) || matchesLegacy(group.getGroupLabels(), requested);
    }

    private boolean matchesLegacy(Map<String, String> labels, String requested) {
        if (labels == null) {
            return false;
        }
        return legacyKeys.stream().map(labels::get)
                .anyMatch(value -> value != null && requested.equals(value.trim()));
    }
}
