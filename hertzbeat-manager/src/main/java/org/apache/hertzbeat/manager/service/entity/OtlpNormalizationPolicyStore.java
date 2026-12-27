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


package org.apache.hertzbeat.manager.service.entity;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.observability.ingestion.normalization.IntegrationOverrides;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpNormalization;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Rule;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpTagRules;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Stores ordered OTLP rules in workspace metadata using compare-and-set revisions. */
@Service
@RequiredArgsConstructor
public class OtlpNormalizationPolicyStore implements OtlpNormalization.Source {

    private static final int MAX_POLICY_BYTES = 256 * 1024;
    private static final int CATALOG_BATCH_SIZE = 256;
    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final ObservedServiceRegistry registry;
    private final Cache<String, OtlpNormalization> compiled = Caffeine.newBuilder()
            .maximumSize(1024)
            .expireAfterWrite(Duration.ofSeconds(5))
            .build();

    private final Cache<ObservedService, Map<String, String>> catalogTags = Caffeine.newBuilder()
            .maximumSize(4096)
            .expireAfterWrite(Duration.ofSeconds(5))
            .build();

    /** A full ordered policy and the revision the administrator based the edit on. */
    public record Policy(Long revision, List<Rule> rules, List<OtlpTagRules.Rule> tagRules, IntegrationOverrides integrationOverrides) {
    }

    private record Definition(List<Rule> rules, List<OtlpTagRules.Rule> tagRules, IntegrationOverrides integrationOverrides) {
    }

    public Policy read(String workspace) {
        return sql.query("SELECT revision,rules_json FROM hzb_otlp_normalization_policy WHERE workspace_id=?",
                (row, index) -> decode(row.getLong("revision"), row.getString("rules_json")), workspace)
                .stream().findFirst().orElseGet(() -> new Policy(0L, List.of(), List.of(), IntegrationOverrides.NONE));
    }

    public Policy save(String workspace, Policy input) {
        Policy draft = resolveDraft(workspace, input);
        long revision = draft.revision();
        long next = revision + 1;
        compile(workspace, draft, next);
        String definition = json.writeValueAsString(new Definition(draft.rules(), draft.tagRules(), draft.integrationOverrides()));
        if (definition.getBytes(StandardCharsets.UTF_8).length > MAX_POLICY_BYTES) {
            throw new IllegalArgumentException("otlp_rename_policy_size");
        }
        try {
            if (revision == 0) {
                sql.update("INSERT INTO hzb_otlp_normalization_policy (workspace_id,revision,rules_json) VALUES (?,?,?)",
                        workspace, next, definition);
            } else if (sql.update("UPDATE hzb_otlp_normalization_policy SET revision=?,rules_json=? WHERE workspace_id=? AND revision=?",
                    next, definition, workspace, revision) != 1) {
                throw conflict();
            }
        } catch (DuplicateKeyException stale) {
            throw conflict();
        }
        // Reload after the write, including if another administrator has already advanced the revision.
        compiled.invalidate(workspace);
        return new Policy(next, List.copyOf(draft.rules()), List.copyOf(draft.tagRules()), draft.integrationOverrides());
    }

    @Override
    public OtlpNormalization snapshot(String workspace) {
        return compiled.get(workspace, key -> {
            Policy current = read(key);
            return compile(key, current, current.revision());
        });
    }

    OtlpNormalization preview(String workspace, Policy input) {
        Policy draft = resolveDraft(workspace, input);
        return compile(workspace, draft, draft.revision() + 1);
    }

    private Policy resolveDraft(String workspace, Policy input) {
        if (input == null || input.revision() == null || input.revision() < 0 || input.revision() == Long.MAX_VALUE) {
            throw new IllegalArgumentException("otlp_rename_policy_revision");
        }
        if (input.tagRules() != null && input.integrationOverrides() != null) {
            return input;
        }
        // Older writers omit sections they cannot edit. The revision check still guards the write.
        Policy current = read(workspace);
        return new Policy(input.revision(), input.rules(), input.tagRules() == null ? current.tagRules() : input.tagRules(),
                input.integrationOverrides() == null ? current.integrationOverrides() : input.integrationOverrides());
    }

    private OtlpNormalization compile(String workspace, Policy input, long revision) {
        return new OtlpNormalization(revision, OtlpRenameRules.compile(input.rules()), OtlpTagRules.compile(input.tagRules()),
                services -> catalog(workspace, services), input.integrationOverrides());
    }

    private Policy decode(long revision, String definition) {
        if (definition.stripLeading().startsWith("[")) {
            return new Policy(revision, json.readerForListOf(Rule.class).readValue(definition), List.of(), IntegrationOverrides.NONE);
        }
        var decoded = json.readValue(definition, Definition.class);
        return new Policy(revision, decoded.rules(), decoded.tagRules() == null ? List.of() : decoded.tagRules(),
                decoded.integrationOverrides() == null ? IntegrationOverrides.NONE : decoded.integrationOverrides());
    }

    private Map<OtlpTagRules.Service, Map<String, String>> catalog(String workspace, Set<OtlpTagRules.Service> services) {
        var byIdentity = new LinkedHashMap<ObservedService, OtlpTagRules.Service>();
        services.forEach(service -> byIdentity.put(
                new ObservedService(workspace, service.environment(), service.namespace(), service.name()), service));
        var cached = catalogTags.getAll(byIdentity.keySet(), keys -> loadCatalog(workspace, keys));
        var tags = new LinkedHashMap<OtlpTagRules.Service, Map<String, String>>();
        cached.forEach((identity, metadata) -> tags.put(byIdentity.get(identity), metadata));
        return Map.copyOf(tags);
    }

    private Map<ObservedService, Map<String, String>> loadCatalog(String workspace, Iterable<? extends ObservedService> keys) {
        var services = new ArrayList<ObservedService>();
        keys.forEach(services::add);
        var result = new LinkedHashMap<ObservedService, Map<String, String>>();
        for (int start = 0; start < services.size(); start += CATALOG_BATCH_SIZE) {
            var batch = services.subList(start, Math.min(start + CATALOG_BATCH_SIZE, services.size()));
            var resolved = registry.resolve(workspace, batch);
            batch.forEach(service -> result.put(service, metadata(resolved.get(service))));
        }
        return result;
    }

    private static Map<String, String> metadata(ObserveEntity entity) {
        if (entity == null) {
            return Map.of();
        }
        var metadata = new LinkedHashMap<String, String>();
        if (entity.getLabels() != null) {
            entity.getLabels().forEach((key, value) -> {
                if (key != null && value != null) {
                    metadata.put(key, value);
                }
            });
        }
        if (entity.getSystem() != null) {
            metadata.put("system", entity.getSystem());
        }
        if (entity.getOwner() != null) {
            metadata.put("owner", entity.getOwner());
        }
        return Map.copyOf(metadata);
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "otlp_rename_policy_conflict");
    }
}
