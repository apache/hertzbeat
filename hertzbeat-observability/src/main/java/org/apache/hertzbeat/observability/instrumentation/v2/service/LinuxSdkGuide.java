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

package org.apache.hertzbeat.observability.instrumentation.v2.service;

import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability.SUPPORTED;
import static org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability.UNSUPPORTED;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ComponentVersionPolicy;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.OfficialComponent;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.OfficialDependency;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.SignalCapabilities;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;

/** The SDK is installed in the user's application. HertzBeat ships only the copyable source examples. */
enum LinuxSdkGuide {
    RUBY(Language.RUBY, "OpenTelemetry Ruby SDK", "1.14.0",
            "https://rubygems.org/gems/opentelemetry-sdk/versions/1.14.0",
            "bash", LinuxSdkExamples.RUBY_SETUP, LinuxSdkExamples.RUBY_EXAMPLE, "", "ruby checkout.rb",
            gem("opentelemetry-exporter-otlp", "0.37.1", "exporter"),
            gem("opentelemetry-logs-sdk", "0.8.1", "logs_sdk"),
            gem("opentelemetry-exporter-otlp-logs", "0.7.1", "exporter"),
            gem("opentelemetry-metrics-sdk", "0.23.0", "metrics_sdk"),
            gem("opentelemetry-exporter-otlp-metrics", "0.15.1", "exporter")),
    RUST(Language.RUST, "OpenTelemetry Rust SDK", "0.33.1",
            "https://crates.io/crates/opentelemetry_sdk/0.33.1",
            "toml", LinuxSdkExamples.RUST_SETUP, LinuxSdkExamples.RUST_EXAMPLE, "cargo build --quiet", "cargo run --quiet",
            dependency("opentelemetry", "0.33.1", "https://crates.io/crates/opentelemetry/0.33.1", "api"),
            dependency("opentelemetry-otlp", "0.33.1", "https://crates.io/crates/opentelemetry-otlp/0.33.1", "exporter")),
    ELIXIR(Language.ELIXIR, "OpenTelemetry Erlang/Elixir SDK", "1.7.0",
            "https://hex.pm/packages/opentelemetry/1.7.0",
            "elixir", LinuxSdkExamples.ELIXIR_SETUP, LinuxSdkExamples.ELIXIR_EXAMPLE, "mix deps.get && mix compile", "mix run checkout.exs",
            dependency("opentelemetry_api", "1.5.1", "https://hex.pm/packages/opentelemetry_api/1.5.1", "api"),
            dependency("opentelemetry_exporter", "1.11.0", "https://hex.pm/packages/opentelemetry_exporter/1.11.0", "exporter")),
    CPP(Language.CPP, "OpenTelemetry C++ SDK", "1.30.0",
            "https://github.com/open-telemetry/opentelemetry-cpp/releases/tag/v1.30.0",
            "cmake", LinuxSdkExamples.CPP_SETUP, LinuxSdkExamples.CPP_EXAMPLE,
            CppProjectGuide.BUILD_SAMPLE, "./build/checkout"),
    SWIFT(Language.SWIFT, "OpenTelemetry Swift SDK", "2.6.0",
            "https://github.com/open-telemetry/opentelemetry-swift-core/releases/tag/2.6.0",
            "swift", LinuxSdkExamples.SWIFT_SETUP, LinuxSdkExamples.SWIFT_EXAMPLE, "swift build --product checkout", "swift run --skip-build checkout",
            dependency("OpenTelemetryProtocolExporterHTTP", "2.6.0",
                    "https://github.com/open-telemetry/opentelemetry-swift/releases/tag/2.6.0", "exporter"));

    private static final String HOST = "instrumentation.location.application_host";

    private final Language language;
    private final OfficialComponent component;
    private final String setupLanguage;
    private final String setup;
    private final String example;
    private final String build;
    private final String run;

    LinuxSdkGuide(Language language, String name, String version, String source, String setupLanguage,
                  String setup, String example, String build, String run, OfficialDependency... dependencies) {
        this.language = language;
        this.component = new OfficialComponent(name, source, version, ComponentVersionPolicy.PINNED, "Apache-2.0",
                HOST, true, false, List.of(dependencies), List.of());
        this.setupLanguage = setupLanguage;
        this.setup = setup;
        this.example = example;
        this.build = build;
        this.run = run;
    }

    static List<RecipeOption> recipes() {
        return Arrays.stream(values()).map(LinuxSdkGuide::recipe).toList();
    }

    static LinuxSdkGuide forLanguage(Language language) {
        return Arrays.stream(values()).filter(guide -> guide.language == language).findFirst().orElse(null);
    }

    private RecipeOption recipe() {
        var capabilities = this == ELIXIR ? new SignalCapabilities(UNSUPPORTED, UNSUPPORTED, SUPPORTED)
                : new SignalCapabilities(SUPPORTED, SUPPORTED, SUPPORTED);
        return new RecipeOption(id(), SourceKind.APPLICATION, "instrumentation.v2.directory.source." + key(), false,
                language, Framework.GENERIC, Method.SDK, List.of(Environment.VM),
                InstrumentationCatalogV2Service.LINUX_PLATFORMS, List.of(Platform.LINUX_AMD64),
                capabilities, List.of(component), List.of(BlockType.LINK, BlockType.NOTE, BlockType.CODE,
                        BlockType.ENVIRONMENT, BlockType.COMMAND, BlockType.CHECK));
    }

    List<GuideBlock> blocks(GuideBlock source, GuideBlock exporter, GuideBlock check, Authentication authentication) {
        var requirements = new GuideBlock("sdk_requirements", BlockType.NOTE,
                "instrumentation.v2.block.sdk_requirements", "instrumentation.v2.guide." + id() + ".requirements",
                HOST, null, null, null, List.of());
        String sample = this == SWIFT
                ? example.formatted(authentication == Authentication.BEARER_TOKEN
                        ? "pairs(\"OTEL_EXPORTER_OTLP_HEADERS\")" : "[(String, String)]()")
                : example;
        var steps = new ArrayList<>(List.of(source, requirements));
        if (this == CPP) {
            steps.add(CppProjectGuide.install());
        }
        steps.add(code("sdk_setup", setupLanguage, setup));
        steps.add(code("sdk_example", key(), sample));
        if (!build.isEmpty()) {
            steps.add(code("sdk_build", "bash", build));
        }
        steps.addAll(List.of(exporter, code("sdk_run", "bash", run), check));
        return List.copyOf(steps);
    }

    private GuideBlock code(String id, String syntax, String content) {
        return new GuideBlock(id, "bash".equals(syntax) ? BlockType.COMMAND : BlockType.CODE,
                "instrumentation.v2.block." + id, null, HOST, syntax, content, null, List.of());
    }

    private String key() {
        return name().toLowerCase(Locale.ROOT);
    }

    private String id() {
        return key() + "_sdk";
    }

    private static OfficialDependency gem(String name, String version, String purpose) {
        return dependency(name, version, "https://rubygems.org/gems/" + name + "/versions/" + version, purpose);
    }

    private static OfficialDependency dependency(String name, String version, String source, String purpose) {
        return new OfficialDependency(name, source, version, "Apache-2.0", "instrumentation.dependency." + purpose, true, false);
    }
}
