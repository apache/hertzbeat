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

package org.apache.hertzbeat.observability.instrumentation.v2;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.SignalCapabilities;
import org.apache.hertzbeat.observability.instrumentation.service.InstrumentationCatalogService;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.CatalogResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceEntry;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceGroup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.Support;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationCatalogV2Service;
import org.junit.jupiter.api.Test;

class InstrumentationSourceCatalogV2ContractTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void rejectsUnsafeAndInconsistentSourceMetadata() {
        SignalCapabilities unsupported =
                new SignalCapabilities(Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.UNSUPPORTED);
        assertThrows(IllegalArgumentException.class, () -> new SourceGroup("../unsafe", "safe.key"));
        assertThrows(IllegalArgumentException.class, () -> new SourceEntry(
                "unsafe",
                "safe.key",
                "safe.description",
                "safe-icon",
                List.of("logs"),
                Support.UNSUPPORTED,
                SourceKind.EXISTING_OPENTELEMETRY,
                List.of(),
                unsupported,
                null));
        assertThrows(IllegalArgumentException.class, () -> new SourceEntry(
                "unsafe",
                "safe.key",
                "safe.description",
                "safe-icon",
                List.of("logs"),
                Support.UNSUPPORTED,
                null,
                List.of(),
                unsupported,
                "https://user:secret@example.test/docs"));
        assertThrows(IllegalArgumentException.class, () -> new CatalogResponse(
                2,
                List.of(new SourceGroup("logs", "safe.logs")),
                List.of(new SourceEntry(
                        "unknown_group",
                        "safe.key",
                        "safe.description",
                        "safe-icon",
                        List.of("missing"),
                        Support.UNSUPPORTED,
                        null,
                        List.of(),
                        unsupported,
                        null)),
                List.of()));
    }

    @Test
    void exposesGroupsSourcesAndRecipesInSingleCatalog() {
        InstrumentationCatalogV2Service recipes =
                new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        var catalog = recipes.catalog();
        JsonNode json = mapper.valueToTree(catalog);

        assertEquals(Set.of("schemaVersion", "groups", "sources", "recipes"), fieldNames(json));
        assertEquals(2, catalog.schemaVersion());
        assertEquals(
                List.of(
                        "quick_start",
                        "applications",
                        "collectors",
                        "logs",
                        "infrastructure"),
                catalog.groups().stream().map(group -> group.id()).toList());
        assertEquals(24, catalog.sources().size());
        assertTrue(catalog.groups().stream().allMatch(group -> catalog.sources().stream()
                .anyMatch(source -> source.groupIds().contains(group.id()))));
        assertEquals(
                catalog.sources().size(),
                catalog.sources().stream().map(SourceEntry::id).distinct().count());
    }

    @Test
    void everyVisibleSourceHasRenderableRecipes() {
        InstrumentationCatalogV2Service recipes =
                new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        InstrumentationSourceGuideV2Registry templates = InstrumentationSourceGuideV2Registry.official();
        var catalog = recipes.catalog();

        assertSource(catalog.sources(), "quick_start", Support.SUPPORTED, SourceKind.QUICK_START);
        for (String id : List.of(
                "java",
                "dotnet",
                "nodejs",
                "python",
                "php",
                "go",
                "ruby",
                "rust",
                "elixir",
                "swift",
                "cpp")) {
            assertSource(catalog.sources(), id, Support.SUPPORTED, SourceKind.APPLICATION);
        }
        assertSource(
                catalog.sources(), "other_languages", Support.PREVIEW, SourceKind.APPLICATION);
        for (String id : List.of(
                "hertzbeat_hybrid_collector",
                "opentelemetry_collector",
                "hertzbeat_host_metrics",
                "hertzbeat_prometheus",
                "hertzbeat_file_logs")) {
            assertSource(catalog.sources(), id, Support.SUPPORTED, SourceKind.EXISTING_OPENTELEMETRY);
        }
        for (String id : List.of("logstash", "vector", "fluent_bit", "fluentd", "syslog", "nginx")) {
            assertSource(catalog.sources(), id, Support.SUPPORTED, SourceKind.EXISTING_OPENTELEMETRY);
            assertSignals(requireSource(catalog.sources(), id), Capability.UNSUPPORTED,
                    Capability.SUPPORTED, Capability.UNSUPPORTED);
        }
        for (String id : List.of("hertzbeat_hybrid_collector", "hertzbeat_file_logs", "hertzbeat_host_metrics",
                "hertzbeat_prometheus", "nginx")) {
            assertTrue(requireSource(catalog.sources(), id).groupIds().contains("collectors"), id);
        }
        assertFalse(catalog.sources().stream().anyMatch(source -> "powershell".equals(source.id())));
        assertFalse(catalog.recipes().stream().anyMatch(recipe -> "powershell".equals(recipe.id())));

        Set<String> recipeIds = recipes.catalog().recipes().stream()
                .map(recipe -> recipe.id())
                .collect(java.util.stream.Collectors.toSet());
        for (SourceEntry source : catalog.sources()) {
            assertTrue(source.groupIds().stream().allMatch(groupId -> catalog.groups().stream()
                    .anyMatch(group -> group.id().equals(groupId))));
            assertFalse(source.support() == Support.UNSUPPORTED);
            assertFalse(source.recipeIds().isEmpty());
            for (String recipeId : source.recipeIds()) {
                assertTrue(recipeIds.contains(recipeId), recipeId);
                assertEquals(
                        source.sourceKind(),
                        recipes.requireRecipe(source.sourceKind(), recipeId).kind());
                if (source.sourceKind() == SourceKind.EXISTING_OPENTELEMETRY) {
                    assertTrue(templates.supports(recipeId), recipeId);
                }
            }
        }
    }

    @Test
    void externalLogRecipesExposeBothLinuxInstallersAndRejectContainerDeployments() {
        var catalog = new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        Map<String, List<String>> versions = Map.of(
                "vector", List.of("0.64.0"),
                "logstash", List.of("9.6.0", "0.167.0"),
                "fluent_bit", List.of("5.2.2", "0.167.0"),
                "fluentd", List.of("1.20.1", "0.167.0"),
                "syslog", List.of("2.39.3", "0.167.0"));
        for (String id : versions.keySet()) {
            var recipe = catalog.requireRecipe(SourceKind.EXISTING_OPENTELEMETRY, id);
            assertFalse(recipe.preview());
            assertEquals(List.of(Environment.VM), recipe.environments());
            assertEquals(List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64), recipe.platforms());
            assertTrue(recipe.supportsRuntime(Environment.VM, Platform.LINUX_AMD64));
            assertFalse(recipe.supportsRuntime(Environment.DOCKER, Platform.LINUX_ARM64));
            assertTrue(recipe.blocksPreview().contains(BlockType.COMMAND));
            assertTrue(recipe.components().stream().allMatch(component ->
                    component.official() && !component.bundledWithHertzBeat()));
            assertEquals(versions.get(id),
                    recipe.components().stream().map(component -> component.version()).toList());
        }
        var vector = catalog.requireRecipe(SourceKind.EXISTING_OPENTELEMETRY, "vector");
        assertTrue(vector.blocksPreview().contains(BlockType.DOWNLOAD));
        assertEquals(2, vector.components().getFirst().artifacts().size());
        assertTrue(vector.components().getFirst().artifacts().getLast().downloadUrl().contains("x86_64-unknown-linux-gnu"));
        var installer = vector.components().getFirst().artifacts().getFirst();
        assertEquals("sha256", installer.algorithm());
        assertTrue(installer.downloadUrl().contains("aarch64-unknown-linux-gnu"));
    }

    @Test
    void keepsNewHostGuidesInPreviewUntilVerifiedWithoutInventingSignals() {
        var recipes = new InstrumentationCatalogV2Service(new InstrumentationCatalogService()).catalog().recipes();
        var limited = List.of("logstash", "fluent_bit", "fluentd", "syslog", "vector", "nginx",
                "ruby_sdk", "swift_sdk", "elixir_sdk", "rust_sdk", "cpp_sdk");
        assertEquals(limited.size(), recipes.stream().filter(r -> !r.previewPlatforms().isEmpty()).count());
        for (String id : limited) {
            var recipe = recipes.stream().filter(r -> id.equals(r.id())).findFirst().orElseThrow();
            assertEquals(List.of(Platform.LINUX_AMD64), recipe.previewPlatforms(), id);
            assertEquals(recipe.signals(), recipe.signalsFor(Environment.VM, Platform.LINUX_ARM64), id);
            var preview = recipe.signalsFor(Environment.VM, Platform.LINUX_AMD64);
            assertEquals(preview, recipe.signalsFor(Environment.VM, null));
            for (var signal : Signal.values()) {
                assertEquals(recipe.signals().capability(signal) == Capability.UNSUPPORTED
                        ? Capability.UNSUPPORTED : Capability.PREVIEW, preview.capability(signal), id);
            }
        }
    }

    @Test
    void advertisesOnlyLinuxDeploymentTargetsAcrossTheEntireDirectory() {
        var recipes = new InstrumentationCatalogV2Service(new InstrumentationCatalogService()).catalog().recipes();
        for (var recipe : recipes) {
            assertEquals(List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64), recipe.platforms(), recipe::id);
            assertTrue(List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64).containsAll(recipe.platforms()), recipe::id);
            assertTrue(List.of(Environment.VM, Environment.DOCKER, Environment.KUBERNETES)
                    .containsAll(recipe.environments()), recipe::id);
        }
    }

    @Test
    void derivesApplicationSignalsFromReferencedRecipeCapabilities() {
        InstrumentationCatalogV2Service recipes =
                new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        var sources = recipes.catalog().sources();

        assertSignals(requireSource(sources, "nodejs"), Capability.SUPPORTED,
                Capability.UNSUPPORTED, Capability.SUPPORTED);
        assertSignals(requireSource(sources, "php"), Capability.UNSUPPORTED,
                Capability.UNSUPPORTED, Capability.SUPPORTED);
        assertSignals(requireSource(sources, "python"), Capability.SUPPORTED,
                Capability.PREVIEW, Capability.SUPPORTED);
        for (String id : List.of("dotnet", "go")) {
            assertSignals(requireSource(sources, id), Capability.SUPPORTED,
                    Capability.SUPPORTED, Capability.SUPPORTED);
        }
        for (String id : List.of("ruby", "rust", "swift", "cpp")) {
            assertSignals(requireSource(sources, id), Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED);
            assertEquals(Support.SUPPORTED, requireSource(sources, id).support());
            assertEquals(List.of(id + "_sdk"), requireSource(sources, id).recipeIds());
        }
        assertSignals(requireSource(sources, "elixir"), Capability.UNSUPPORTED,
                Capability.UNSUPPORTED, Capability.SUPPORTED);
        assertEquals(List.of("elixir_sdk"), requireSource(sources, "elixir").recipeIds());
        assertSignals(requireSource(sources, "other_languages"), Capability.PREVIEW, Capability.PREVIEW, Capability.PREVIEW);
        assertEquals(Support.PREVIEW, requireSource(sources, "other_languages").support());
    }

    private void assertSource(
            List<SourceEntry> sources, String id, Support support, SourceKind sourceKind) {
        SourceEntry source = requireSource(sources, id);
        assertEquals(support, source.support());
        assertEquals(sourceKind, source.sourceKind());
        assertFalse(source.recipeIds().isEmpty());
        assertNotNull(source.iconKey());
    }

    private SourceEntry requireSource(List<SourceEntry> sources, String id) {
        return sources.stream()
                .filter(source -> source.id().equals(id))
                .findFirst()
                .orElseThrow();
    }

    private void assertSignals(
            SourceEntry source, Capability metrics, Capability logs, Capability traces) {
        assertEquals(metrics, source.signals().metrics());
        assertEquals(logs, source.signals().logs());
        assertEquals(traces, source.signals().traces());
    }

    private Set<String> fieldNames(JsonNode node) {
        Set<String> names = new HashSet<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }
}
