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

package org.apache.hertzbeat.observability.instrumentation.service;

import java.util.List;
import java.util.Locale;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ArtifactVerification;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability;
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
import org.springframework.stereotype.Service;

/**
 * Defines the official application recipes and their pinned components.
 */
@Service
public class InstrumentationCatalogService {

    private static final List<Environment> LINUX_ENVIRONMENTS = List.of(
            Environment.VM, Environment.DOCKER, Environment.KUBERNETES);
    private static final List<Platform> LINUX_PLATFORMS = List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64);
    private static final String PHP_EXTENSION_VERSION = "1.5.0";
    private static final String PHP_GRPC_EXTENSION_VERSION = "1.86.1";

    public List<RecipeOption> applicationRecipes() {
        var java = new ApplicationGuide(
                Method.ZERO_CODE,
                false,
                capabilities(Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED),
                component(
                        "OpenTelemetry Java Agent",
                        "https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/tag/v2.34.0",
                        "2.34.0",
                        List.of(),
                        List.of(artifact(
                                "opentelemetry-javaagent.jar",
                                "https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/"
                                        + "download/v2.34.0/opentelemetry-javaagent.jar",
                                "sha256",
                                "da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d",
                                "https://api.github.com/repos/open-telemetry/opentelemetry-java-instrumentation/"
                                        + "releases/tags/v2.34.0"))));
        var dotnet = new ApplicationGuide(
                Method.ZERO_CODE,
                false,
                capabilities(Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED),
                component(
                        "OpenTelemetry .NET Automatic Instrumentation",
                        "https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/tag/v1.20.0",
                        "1.20.0"));
        var node = new ApplicationGuide(
                Method.ZERO_CODE,
                false,
                capabilities(Capability.SUPPORTED, Capability.UNSUPPORTED, Capability.SUPPORTED),
                component(
                        "@opentelemetry/auto-instrumentations-node",
                        "https://www.npmjs.com/package/@opentelemetry/auto-instrumentations-node/v/0.84.1",
                        "0.84.1",
                        List.of(dependency(
                                "@opentelemetry/api",
                                "https://www.npmjs.com/package/@opentelemetry/api/v/1.10.0",
                                "1.10.0",
                                "instrumentation.dependency.api")),
                        List.of()));
        var python = new ApplicationGuide(
                Method.ZERO_CODE,
                false,
                capabilities(Capability.SUPPORTED, Capability.PREVIEW, Capability.SUPPORTED),
                component(
                        "opentelemetry-distro",
                        "https://pypi.org/project/opentelemetry-distro/0.64b0/",
                        "0.64b0",
                        List.of(
                                dependency(
                                        "opentelemetry-exporter-otlp",
                                        "https://pypi.org/project/opentelemetry-exporter-otlp/1.43.0/",
                                        "1.43.0",
                                        "instrumentation.dependency.exporter"),
                                dependency(
                                        "opentelemetry-instrumentation-logging",
                                        "https://pypi.org/project/opentelemetry-instrumentation-logging/0.64b0/",
                                        "0.64b0",
                                        "instrumentation.dependency.framework_instrumentation")),
                        List.of()));
        var phpArtifacts = List.of(
                phpArchive("opentelemetry", PHP_EXTENSION_VERSION,
                        "796676e071b2c6502c4dbdacccd1a2b29e12bf81d5d514b7ba85ce37de232073"),
                phpArchive("grpc", PHP_GRPC_EXTENSION_VERSION,
                        "53f6c04acb54089b625086158cf388fd38320623c0aa131768e8668f6d2d063f"));
        var phpGeneric = new ApplicationGuide(
                Method.ZERO_CODE,
                false,
                capabilities(Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.SUPPORTED),
                component(
                        "OpenTelemetry PHP extension",
                        "https://pecl.php.net/package/opentelemetry/" + PHP_EXTENSION_VERSION,
                        PHP_EXTENSION_VERSION,
                        phpDependencies("opentelemetry-auto-psr18", "1.5.0"),
                        phpArtifacts));
        var phpLaravel = new ApplicationGuide(
                Method.ZERO_CODE,
                false,
                capabilities(Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.SUPPORTED),
                component(
                        "OpenTelemetry PHP extension",
                        "https://pecl.php.net/package/opentelemetry/" + PHP_EXTENSION_VERSION,
                        PHP_EXTENSION_VERSION,
                        phpDependencies("opentelemetry-auto-laravel", "1.12.0"),
                        phpArtifacts));
        var goSdk = new ApplicationGuide(
                Method.SDK,
                false,
                capabilities(Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED),
                component(
                        "OpenTelemetry Go SDK",
                        "https://github.com/open-telemetry/opentelemetry-go/releases/tag/v1.48.0",
                        "1.48.0",
                        List.of(
                                dependency(
                                        "go.opentelemetry.io/otel/sdk/metric",
                                        "https://pkg.go.dev/go.opentelemetry.io/otel/sdk/metric@v1.48.0",
                                        "1.48.0",
                                        "instrumentation.dependency.metrics_sdk"),
                                dependency(
                                        "go.opentelemetry.io/contrib/exporters/autoexport",
                                        "https://pkg.go.dev/go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0",
                                        "0.73.0",
                                        "instrumentation.dependency.exporter"),
                                dependency(
                                        "go.opentelemetry.io/otel/sdk/log",
                                        "https://pkg.go.dev/go.opentelemetry.io/otel/sdk/log@v1.48.0",
                                        "1.48.0",
                                        "instrumentation.dependency.logs_sdk")),
                        List.of()));
        var goEbpf = new ApplicationGuide(
                Method.EBPF,
                true,
                capabilities(Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.PREVIEW),
                component(
                        "OpenTelemetry Go zero-code instrumentation",
                        "https://github.com/open-telemetry/opentelemetry-go-instrumentation/releases/tag/v0.25.0",
                        "0.25.0"));
        var generic = new ApplicationGuide(
                Method.SDK,
                true,
                capabilities(Capability.PREVIEW, Capability.PREVIEW, Capability.PREVIEW),
                languageSpecificComponent(
                        "Official OpenTelemetry SDK",
                        "https://opentelemetry.io/docs/languages/"));

        return List.of(
                java.recipe(Language.JAVA, Framework.SPRING_BOOT),
                java.recipe(Language.JAVA, Framework.JAVA_JAR),
                dotnet.recipe(Language.DOTNET, Framework.ASPNET_CORE),
                node.recipe(Language.NODEJS, Framework.NODEJS),
                node.recipe(Language.NODEJS, Framework.EXPRESS),
                python.recipe(Language.PYTHON, Framework.DJANGO),
                python.recipe(Language.PYTHON, Framework.FLASK),
                phpGeneric.recipe(Language.PHP, Framework.PHP_GENERIC),
                phpLaravel.recipe(Language.PHP, Framework.LARAVEL),
                goSdk.recipe(Language.GO, Framework.GO_GENERIC),
                goEbpf.recipe(Language.GO, Framework.GO_GENERIC),
                generic.recipe(Language.GENERIC, Framework.GENERIC));
    }

    private record ApplicationGuide(
            Method method, boolean preview, SignalCapabilities signals, OfficialComponent component) {

        RecipeOption recipe(Language language, Framework framework) {
            String id = method == Method.EBPF ? "go_ebpf_preview"
                    : language.name().toLowerCase(Locale.ROOT) + "_"
                    + framework.name().toLowerCase(Locale.ROOT) + "_"
                    + method.name().toLowerCase(Locale.ROOT) + (preview ? "_preview" : "");
            return new RecipeOption(
                    id, SourceKind.APPLICATION, "instrumentation.v2.recipe." + id, preview, language, framework,
                    method, LINUX_ENVIRONMENTS, LINUX_PLATFORMS, List.of(), signals, List.of(component),
                    List.of(BlockType.DOWNLOAD, BlockType.ENVIRONMENT, BlockType.COMMAND, BlockType.CHECK));
        }
    }

    private SignalCapabilities capabilities(Capability metrics, Capability logs, Capability traces) {
        return new SignalCapabilities(metrics, logs, traces);
    }

    private OfficialComponent component(String name, String sourceUrl, String version) {
        return component(name, sourceUrl, version, List.of(), List.of());
    }

    private OfficialComponent component(
            String name,
            String sourceUrl,
            String version,
            List<OfficialDependency> dependencies,
            List<ArtifactVerification> artifacts) {
        return new OfficialComponent(
                name,
                sourceUrl,
                version,
                ComponentVersionPolicy.PINNED,
                "Apache-2.0",
                "instrumentation.location.application_host",
                true,
                false,
                dependencies,
                artifacts);
    }

    private OfficialComponent languageSpecificComponent(String name, String sourceUrl) {
        return new OfficialComponent(
                name,
                sourceUrl,
                null,
                ComponentVersionPolicy.LANGUAGE_SPECIFIC,
                "Apache-2.0",
                "instrumentation.location.application_host",
                true,
                false,
                List.of(),
                List.of());
    }

    private ArtifactVerification phpArchive(String name, String version, String digest) {
        String file = name + "-" + version + ".tgz";
        return artifact(file, "https://pecl.php.net/get/" + file, "sha256", digest,
                "https://pecl.php.net/package/" + name + "/" + version);
    }

    private List<OfficialDependency> phpDependencies(String instrumentationPackage, String version) {
        return List.of(
                dependency(
                        "open-telemetry/sdk",
                        "https://packagist.org/packages/open-telemetry/sdk",
                        "1.19.0",
                        "instrumentation.dependency.sdk"),
                dependency(
                        "open-telemetry/exporter-otlp",
                        "https://packagist.org/packages/open-telemetry/exporter-otlp",
                        "1.7.0",
                        "instrumentation.dependency.exporter"),
                dependency(
                        "grpc",
                        "https://pecl.php.net/package/grpc/" + PHP_GRPC_EXTENSION_VERSION,
                        PHP_GRPC_EXTENSION_VERSION,
                        "instrumentation.dependency.exporter"),
                dependency(
                        "open-telemetry/transport-grpc",
                        "https://packagist.org/packages/open-telemetry/transport-grpc",
                        "1.4.0",
                        "instrumentation.dependency.exporter"),
                dependency(
                        "grpc/grpc",
                        "https://packagist.org/packages/grpc/grpc",
                        "1.86.1",
                        "instrumentation.dependency.exporter"),
                dependency(
                        "open-telemetry/" + instrumentationPackage,
                        "https://packagist.org/packages/open-telemetry/" + instrumentationPackage,
                        version,
                        "instrumentation.dependency.framework_instrumentation"));
    }

    private OfficialDependency dependency(String name, String sourceUrl, String version, String purposeKey) {
        return new OfficialDependency(name, sourceUrl, version, "Apache-2.0", purposeKey, true, false);
    }

    private ArtifactVerification artifact(
            String name, String downloadUrl, String algorithm, String digest, String provenanceUrl) {
        return new ArtifactVerification(name, downloadUrl, algorithm, digest, provenanceUrl);
    }
}
