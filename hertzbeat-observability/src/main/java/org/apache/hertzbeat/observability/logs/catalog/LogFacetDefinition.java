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

package org.apache.hertzbeat.observability.logs.catalog;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.common.observability.dto.log.LogFacets;
import org.apache.hertzbeat.observability.ingestion.redaction.OtlpIngestionRedactionService;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;

/** A workspace facet identifies a literal raw field. Sources are ordered by remapping priority. */
public record LogFacetDefinition(String field, String label, String group, String kind, String type, List<String> sources) {
    private static final Set<String> TYPES = Set.of("string", "integer", "double", "boolean");
    private static final OtlpIngestionRedactionService REDACTION = new OtlpIngestionRedactionService();

    public LogFacetDefinition {
        LogFacets.Field target = LogFacets.Field.parse(field);
        if (!text(label) || !text(group) || !Set.of("dimension", "measure").contains(kind == null ? "" : kind)
                || !TYPES.contains(type == null ? "" : type)
                || "measure".equals(kind) && !Set.of("integer", "double").contains(type)
                || "builtin".equals(target.source()) && !"string".equals(type)
                || sources == null || sources.size() > 16) {
            throw invalid();
        }
        if (!sources.isEmpty()) {
            if (!"attribute".equals(target.source()) || protectedKey(target.key()) || "log.record.uid".equals(target.key())) {
                throw invalid();
            }
            for (String source : sources) {
                var input = LogFacets.Field.parse(source);
                if ("builtin".equals(input.source()) || protectedKey(input.key())) {
                    throw invalid();
                }
            }
        }
        if (OtlpResourceSemanticAttributes.HERTZBEAT_WORKSPACE_ID_KEYS.contains(target.key())) {
            throw invalid();
        }
        sources = List.copyOf(sources);
    }

    /** Each source maps to one destination; a destination cannot feed another alias. */
    public static List<LogFacetDefinition> validate(List<LogFacetDefinition> definitions) {
        if (definitions == null || definitions.size() > 128) {
            throw invalid();
        }
        var fields = new HashSet<String>();
        var inputs = new HashSet<String>();
        var targets = new HashSet<String>();
        for (var definition : definitions) {
            if (definition == null || !fields.add(definition.field())) {
                throw invalid();
            }
            if (!definition.sources().isEmpty()) {
                targets.add(definition.field());
                for (String source : definition.sources()) {
                    if (!inputs.add(source)) {
                        throw invalid();
                    }
                }
            }
        }
        for (String target : targets) {
            if (inputs.contains(target) || targets.stream().anyMatch(other -> other.startsWith(target + "."))) {
                throw invalid();
            }
        }
        return List.copyOf(definitions);
    }

    private static boolean protectedKey(String key) {
        return key.startsWith("hertzbeat.") || key.startsWith("hertzbeat_")
                || OtlpResourceSemanticAttributes.HERTZBEAT_WORKSPACE_ID_KEYS.contains(key)
                || OtlpResourceSemanticAttributes.HERTZBEAT_COLLECTOR_ID_KEYS.contains(key)
                || REDACTION.isSensitiveKey(key);
    }

    private static boolean text(String value) {
        return value != null && !value.isBlank() && value.equals(value.strip()) && value.length() <= 80
                && value.chars().noneMatch(Character::isISOControl);
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid_log_facet_definition");
    }
}
