/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.instrumentation.v2.service;

import java.util.ArrayList;
import java.util.List;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ArtifactVerification;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ComponentVersionPolicy;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.OfficialComponent;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.SignalCapabilities;
import org.apache.hertzbeat.observability.instrumentation.service.InstrumentationCatalogService;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.CatalogResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException.ErrorCode;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.LinuxContrib;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Builds the instrumentation decision catalog from the application capability matrix. */
@Service
public class InstrumentationCatalogV2Service {

    static final List<Platform> LINUX_PLATFORMS = List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64);

    private final CatalogResponse catalog;

    public InstrumentationCatalogV2Service(InstrumentationCatalogService applications) {
        this(applications, InstrumentationSourceGuideV2Registry.official());
    }

    @Autowired
    public InstrumentationCatalogV2Service(
            InstrumentationCatalogService applications, InstrumentationSourceGuideV2Registry templates) {
        this.catalog = build(applications, templates);
    }

    public CatalogResponse catalog() {
        return catalog;
    }

    public RecipeOption requireRecipe(SourceKind kind, String recipeId) {
        return catalog.recipes().stream()
                .filter(recipe -> recipe.kind() == kind && recipe.id().equals(recipeId))
                .findFirst()
                .orElseThrow(() -> new InstrumentationV2RequestException(ErrorCode.SELECTION_INVALID));
    }

    private CatalogResponse build(
            InstrumentationCatalogService applications, InstrumentationSourceGuideV2Registry templates) {
        List<RecipeOption> recipes = new ArrayList<>();
        recipes.add(quickStart());
        recipes.addAll(applications.applicationRecipes());
        recipes.addAll(LinuxSdkGuide.recipes());
        recipes.addAll(sourceRecipes());
        InstrumentationSourceCatalogV2Builder.Directory directory =
                new InstrumentationSourceCatalogV2Builder(recipes, templates).build();
        return new CatalogResponse(2, directory.groups(), directory.sources(), recipes);
    }

    private RecipeOption quickStart() {
        OfficialComponent demo = new OfficialComponent(
                "OpenTelemetry telemetrygen",
                "https://github.com/open-telemetry/opentelemetry-collector-contrib/"
                        + "tree/v0.167.0/cmd/telemetrygen",
                "0.167.0",
                ComponentVersionPolicy.PINNED,
                "Apache-2.0",
                "instrumentation.location.application_host",
                true,
                false,
                List.of(),
                List.of());
        return new RecipeOption(
                "opentelemetry_telemetrygen",
                SourceKind.QUICK_START,
                "instrumentation.v2.recipe.opentelemetry_telemetrygen",
                false,
                null,
                null,
                null,
                List.of(Environment.VM),
                LINUX_PLATFORMS, List.of(),
                supportedSignals(),
                List.of(demo),
                List.of(
                        BlockType.DOWNLOAD,
                        BlockType.COMMAND,
                        BlockType.CHECK,
                        BlockType.NOTE));
    }

    private List<RecipeOption> sourceRecipes() {
        OfficialComponent hertzBeat = component(
                "HertzBeat Hybrid Collector",
                "https://github.com/apache/hertzbeat",
                "Apache-2.0",
                "instrumentation.location.hertzbeat_collector");
        return List.of(
                sourceRecipe(
                        "hertzbeat_hybrid_collector",
                        "instrumentation.v2.recipe.hertzbeat_hybrid_collector",
                        supportedSignals(),
                        hertzBeat),
                sourceRecipe(
                        "opentelemetry_collector",
                        "instrumentation.v2.recipe.opentelemetry_collector",
                        supportedSignals(),
                        LinuxContrib.component()),
                bridgedLogs("logstash", "Logstash", "9.6.0",
                        "https://www.elastic.co/docs/reference/logstash/plugins/plugins-outputs-tcp", "Elastic-2.0"),
                bridgedLogs("fluent_bit", "Fluent Bit", "5.2.2",
                        "https://docs.fluentbit.io/manual/data-pipeline/outputs/forward", "Apache-2.0"),
                bridgedLogs("fluentd", "Fluentd", "1.20.1",
                        "https://docs.fluentd.org/output/forward", "Apache-2.0"),
                bridgedLogs("syslog", "util-linux logger", "2.39.3",
                        "https://man7.org/linux/man-pages/man1/logger.1.html", "BSD-4-Clause"),
                new RecipeOption("nginx", SourceKind.EXISTING_OPENTELEMETRY, "instrumentation.v2.recipe.nginx",
                        false, null, null, null, List.of(Environment.VM), LINUX_PLATFORMS, List.of(Platform.LINUX_AMD64),
                        capabilities(Capability.UNSUPPORTED, Capability.SUPPORTED, Capability.UNSUPPORTED),
                        List.of(hertzBeat, pinned("NGINX", "1.24.0",
                                "https://nginx.org/en/docs/http/ngx_http_log_module.html", "BSD-2-Clause",
                                "instrumentation.location.nginx", List.of())),
                        List.of(BlockType.NOTE, BlockType.ENVIRONMENT, BlockType.CODE, BlockType.CHECK)),
                vector(),
                sourceRecipe(
                        "hertzbeat_host_metrics",
                        "instrumentation.v2.recipe.hertzbeat_host_metrics",
                        capabilities(Capability.SUPPORTED, Capability.UNSUPPORTED, Capability.UNSUPPORTED),
                        hertzBeat),
                sourceRecipe(
                        "hertzbeat_prometheus",
                        "instrumentation.v2.recipe.hertzbeat_prometheus",
                        capabilities(Capability.SUPPORTED, Capability.UNSUPPORTED, Capability.UNSUPPORTED),
                        hertzBeat),
                sourceRecipe(
                        "hertzbeat_file_logs",
                        "instrumentation.v2.recipe.hertzbeat_file_logs",
                        capabilities(Capability.UNSUPPORTED, Capability.SUPPORTED, Capability.UNSUPPORTED),
                        hertzBeat));
    }

    private RecipeOption bridgedLogs(String id, String name, String version, String url, String license) {
        return externalLogs(id, List.of(
                pinned(name, version, url, license, "instrumentation.location." + id, List.of()),
                LinuxContrib.component()),
                List.of(BlockType.NOTE, BlockType.DOWNLOAD, BlockType.ENVIRONMENT,
                        BlockType.CODE, BlockType.COMMAND, BlockType.CHECK));
    }

    private RecipeOption vector() {
        return externalLogs("vector", List.of(
                pinned("Vector", InstrumentationSourceGuideV2Registry.VECTOR_VERSION,
                        "https://vector.dev/docs/reference/configuration/sinks/opentelemetry/",
                        "MPL-2.0", "instrumentation.location.vector",
                        InstrumentationSourceGuideV2Registry.VECTOR_ARCHIVES.artifacts())),
                List.of(BlockType.NOTE, BlockType.DOWNLOAD, BlockType.ENVIRONMENT, BlockType.CODE,
                        BlockType.COMMAND, BlockType.CHECK));
    }

    private RecipeOption externalLogs(String id, List<OfficialComponent> components, List<BlockType> blocks) {
        return new RecipeOption(id, SourceKind.EXISTING_OPENTELEMETRY, "instrumentation.v2.recipe." + id,
                false, null, null, null, List.of(Environment.VM), LINUX_PLATFORMS, List.of(Platform.LINUX_AMD64),
                capabilities(Capability.UNSUPPORTED, Capability.SUPPORTED, Capability.UNSUPPORTED),
                components, blocks);
    }

    private OfficialComponent pinned(String name, String version, String sourceUrl, String license,
            String location, List<ArtifactVerification> artifacts) {
        return new OfficialComponent(name, sourceUrl, version, ComponentVersionPolicy.PINNED, license,
                location, true, false, List.of(), artifacts);
    }

    private RecipeOption sourceRecipe(
            String id,
            String labelKey,
            SignalCapabilities signals,
            OfficialComponent component) {
        return new RecipeOption(
                id,
                SourceKind.EXISTING_OPENTELEMETRY,
                labelKey,
                false,
                null,
                null,
                null,
                List.of(Environment.VM, Environment.DOCKER, Environment.KUBERNETES),
                LINUX_PLATFORMS, List.of(),
                signals,
                List.of(component),
                "opentelemetry_collector".equals(id)
                        ? List.of(BlockType.DOWNLOAD, BlockType.ENVIRONMENT, BlockType.CODE, BlockType.NOTE,
                                BlockType.COMMAND, BlockType.CHECK)
                        : List.of(BlockType.ENVIRONMENT, BlockType.CODE, BlockType.NOTE, BlockType.COMMAND, BlockType.CHECK));
    }

    private OfficialComponent component(
            String name, String sourceUrl, String license, String installationLocationKey) {
        return new OfficialComponent(
                name,
                sourceUrl,
                null,
                ComponentVersionPolicy.LANGUAGE_SPECIFIC,
                license,
                installationLocationKey,
                true,
                false,
                List.of(),
                List.of());
    }

    private SignalCapabilities supportedSignals() {
        return capabilities(Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED);
    }

    private SignalCapabilities capabilities(Capability metrics, Capability logs, Capability traces) {
        return new SignalCapabilities(metrics, logs, traces);
    }
}
