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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.manager.service.entity.OtlpNormalizationPolicyStore.Policy;
import org.apache.hertzbeat.observability.ingestion.normalization.IntegrationOverrides;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpNormalization.TagInput;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpTagRules;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

class OtlpNormalizationPolicyStoreTest {

    private final EmbeddedDatabase db = new EmbeddedDatabaseBuilder().generateUniqueName(true)
            .setType(EmbeddedDatabaseType.H2).build();
    private final JdbcTemplate sql = new JdbcTemplate(db);
    private final ObjectMapper json = new ObjectMapper();
    private final OtlpNormalizationPolicyStore store = new OtlpNormalizationPolicyStore(sql, json, mock(ObservedServiceRegistry.class));

    OtlpNormalizationPolicyStoreTest() {
        sql.execute("CREATE TABLE hzb_otlp_normalization_policy (workspace_id VARCHAR PRIMARY KEY, revision BIGINT, rules_json TEXT)");
    }

    @AfterEach
    void close() {
        db.shutdown();
    }

    @Test
    void readsBothHistoricalFormatsAndRetainsTheirRuleOrder() {
        String rules = """
                [{"id":"one","kind":"SERVICE","enabled":true,"pattern":"a","replacement":"b"},
                 {"id":"two","kind":"SERVICE","enabled":true,"pattern":"a","replacement":"c"}]
                """;
        var documents = Map.of("array", rules, "object", "{\"rules\":" + rules + "}");
        documents.forEach((workspace, old) -> {
            sql.update("INSERT INTO hzb_otlp_normalization_policy VALUES (?,?,?)", workspace, 9, old);
            var saved = store.read(workspace);
            assertEquals(List.of("one", "two"), saved.rules().stream().map(rule -> rule.id()).toList());
            assertEquals(List.of(), saved.tagRules());
            assertEquals(IntegrationOverrides.NONE, saved.integrationOverrides());
            assertEquals("b", store.snapshot(workspace).preview(Map.of("service.name", "a"), null).getFirst().after());
        });
    }

    @Test
    void olderWriterPreservesNewerPolicySectionsAndAnExplicitClearStillWorks() {
        var migration = new IntegrationOverrides(false, Set.of(new IntegrationOverrides.Name("checkout", "sqlite")));
        var tags = List.of(new OtlpTagRules.Rule("team", true, null, "team.name", OtlpTagRules.Source.FIXED,
                "operations", Set.of(OtlpTagRules.Signal.TRACES)));
        store.save("one", new Policy(0L, List.of(), tags, migration));
        var oldWriter = json.readValue("""
                {"revision":1,"rules":[]}
                """, Policy.class);

        var sample = new TagInput(Map.of("service.name", "checkout"), OtlpTagRules.Signal.TRACES);
        assertEquals("operations", store.preview("one", oldWriter).previewTags(List.of(sample)).getFirst().getFirst().value());
        Policy kept = store.save("one", oldWriter);
        assertEquals(tags, kept.tagRules());
        assertEquals(migration, kept.integrationOverrides());
        assertEquals(kept, store.read("one"));
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> store.save("one", oldWriter)).getStatusCode().value());
        assertEquals(IntegrationOverrides.NONE, store.read("two").integrationOverrides());

        var previousWriter = store.save("one", new Policy(kept.revision(), List.of(), List.of(), null));
        assertEquals(migration, previousWriter.integrationOverrides());
        assertEquals(List.of(), previousWriter.tagRules());
        var cleared = store.save("one", new Policy(previousWriter.revision(), List.of(), List.of(), IntegrationOverrides.NONE));
        assertEquals(List.of(), cleared.tagRules());
        assertEquals(IntegrationOverrides.NONE, cleared.integrationOverrides());
        assertEquals(cleared, store.read("one"));
    }

    @Test
    void rejectsInvalidPairsAndMissingRulesBeforeChangingTheSavedRevision() {
        var saved = store.save("one", new Policy(0L, List.of(), List.of(), IntegrationOverrides.NONE));
        assertThrows(JacksonException.class, () -> json.readValue("""
                {"revision":1,"rules":[],"integrationOverrides":{"all":true,"selected":[{"baseService":"same","overrideService":"same"}]}}
                """, Policy.class));
        assertThrows(JacksonException.class, () -> json.readValue("""
                {"revision":1,"rules":[],"integrationOverrides":{"all":true,"selected":null}}
                """, Policy.class));
        assertThrows(IllegalArgumentException.class, () -> store.save("one", new Policy(1L, null, List.of(), IntegrationOverrides.NONE)));
        assertEquals(saved, store.read("one"));
    }
}
