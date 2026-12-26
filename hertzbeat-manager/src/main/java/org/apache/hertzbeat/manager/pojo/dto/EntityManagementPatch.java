/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.pojo.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.util.StringUtils;

/** Sparse write contract for fields owned by the ordinary entity editor. */
public class EntityManagementPatch {

    private static final Set<String> SUPPORTED_FIELDS = Set.of(
            "type", "name", "displayName", "namespace", "environment", "owner", "system", "lifecycle",
            "tier", "criticality", "runbook", "description", "labels", "tags"
    );
    private static final Set<String> REFERENCE_FIELDS = Set.of("type", "name", "namespace", "environment");

    private final Map<String, Object> values = new LinkedHashMap<>();

    @JsonAnySetter
    public void put(String name, Object value) {
        if (!SUPPORTED_FIELDS.contains(name)) {
            throw new IllegalArgumentException("Unsupported entity management field: " + name);
        }
        values.put(name, value);
    }

    @JsonIgnore
    public Set<String> fields() {
        return new LinkedHashSet<>(values.keySet());
    }

    public boolean has(String field) {
        return values.containsKey(field);
    }

    @JsonIgnore
    public boolean hasReferenceFields() {
        return values.keySet().stream().anyMatch(REFERENCE_FIELDS::contains);
    }

    @JsonIgnore
    public boolean isEmpty() {
        return values.isEmpty();
    }

    public String text(String field) {
        if (!values.containsKey(field)) {
            throw new IllegalStateException("Entity management field is not present: " + field);
        }
        Object value = values.get(field);
        if (value == null) {
            return null;
        }
        if (!(value instanceof String text)) {
            throw new IllegalArgumentException("Entity management field must be text: " + field);
        }
        return StringUtils.hasText(text) ? text.trim() : null;
    }

    public Map<String, String> labels() {
        Object value = values.get("labels");
        if (value == null) {
            return null;
        }
        if (!(value instanceof Map<?, ?> source)) {
            throw new IllegalArgumentException("Entity management field must be an object: labels");
        }
        Map<String, String> labels = new LinkedHashMap<>();
        source.forEach((key, item) -> {
            if (!(key instanceof String label) || !(item instanceof String text) || !StringUtils.hasText(label)) {
                throw new IllegalArgumentException("Entity management labels must contain text values");
            }
            labels.put(label.trim(), text.trim());
        });
        return labels;
    }

    public List<String> tags() {
        Object value = values.get("tags");
        if (value == null) {
            return null;
        }
        if (!(value instanceof List<?> source)) {
            throw new IllegalArgumentException("Entity management field must be an array: tags");
        }
        List<String> tags = new ArrayList<>();
        for (Object item : source) {
            if (!(item instanceof String tag)) {
                throw new IllegalArgumentException("Entity management tags must contain text values");
            }
            if (StringUtils.hasText(tag)) {
                tags.add(tag.trim());
            }
        }
        return tags;
    }
}
