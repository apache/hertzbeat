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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ComponentVersionPolicy;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

class InstrumentationCatalogServiceTest {

    private static final Set<String> OFFICIAL_SOURCE_HOSTS = Set.of(
            "github.com",
            "npmjs.com",
            "www.npmjs.com",
            "pypi.org",
            "pecl.php.net",
            "packagist.org",
            "pkg.go.dev",
            "opentelemetry.io");

    private final List<RecipeOption> recipes = new InstrumentationCatalogService().applicationRecipes();

    private RecipeOption recipe(Language language, Framework framework, Method method) {
        return recipes.stream()
                .filter(item -> item.language() == language && item.framework() == framework && item.method() == method)
                .findFirst().orElseThrow();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("officialSignalMatrix")
    void publishesMethodSpecificSignalMaturityFromCurrentOfficialGuidance(SignalScenario scenario) {
        var method = recipe(scenario.language(), scenario.framework(), scenario.method());

        assertEquals(scenario.metrics(), method.signals().metrics());
        assertEquals(scenario.logs(), method.signals().logs());
        assertEquals(scenario.traces(), method.signals().traces());
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("environmentAndPlatformMatrix")
    void publishesExactEnvironmentAndPlatformMatrixForEverySelection(SupportScenario scenario) {
        var method = recipe(scenario.language(), scenario.framework(), scenario.method());

        assertEquals(scenario.environments(), method.environments());
        assertEquals(scenario.platforms(), method.platforms());
    }

    @Test
    void disclosesEveryAdditionalOfficialPackageRenderedByNodeAndPythonGuides() {
        var node = recipe(Language.NODEJS, Framework.EXPRESS, Method.ZERO_CODE);
        assertEquals(
                List.of("@opentelemetry/api@1.10.0"),
                node.components().getFirst().dependencies().stream()
                        .map(dependency -> dependency.name() + "@" + dependency.version())
                        .toList());

        var python = recipe(Language.PYTHON, Framework.DJANGO, Method.ZERO_CODE);
        assertEquals(
                List.of(
                        "opentelemetry-exporter-otlp@1.43.0",
                        "opentelemetry-instrumentation-logging@0.64b0"),
                python.components().getFirst().dependencies().stream()
                        .map(dependency -> dependency.name() + "@" + dependency.version())
                        .toList());
    }

    @Test
    void exposesPinnedOfficialComponentsWithoutBundlingLanguageAgents() {
        assertEquals(12, recipes.size());
        assertEquals(7, recipes.stream().map(RecipeOption::language).distinct().count());

        var java = recipe(Language.JAVA, Framework.SPRING_BOOT, Method.ZERO_CODE);
        assertEquals("OpenTelemetry Java Agent", java.components().getFirst().name());
        assertEquals("2.34.0", java.components().getFirst().version());
        assertEquals("Apache-2.0", java.components().getFirst().license());
        assertEquals(ComponentVersionPolicy.PINNED, java.components().getFirst().versionPolicy());
        assertTrue(java.components().getFirst().official());
        assertFalse(java.components().getFirst().bundledWithHertzBeat());
        assertEquals(1, java.components().getFirst().artifacts().size());
        assertEquals("sha256", java.components().getFirst().artifacts().getFirst().algorithm());
        assertEquals(
                "da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d",
                java.components().getFirst().artifacts().getFirst().digest());
        assertTrue(java.components().getFirst().artifacts().getFirst().provenanceUrl().contains("releases/tags/v2.34.0"));
        assertEquals(Capability.SUPPORTED, java.signals().metrics());
        assertEquals(Capability.SUPPORTED, java.signals().logs());
        assertEquals(Capability.SUPPORTED, java.signals().traces());

        var dotnet = recipe(Language.DOTNET, Framework.ASPNET_CORE, Method.ZERO_CODE);
        assertEquals("1.20.0", dotnet.components().getFirst().version());
        assertFalse(dotnet.components().getFirst().bundledWithHertzBeat());
        assertEquals(Capability.SUPPORTED, dotnet.signals().logs());

        var node = recipe(Language.NODEJS, Framework.EXPRESS, Method.ZERO_CODE);
        assertEquals("0.84.1", node.components().getFirst().version());

        var python = recipe(Language.PYTHON, Framework.DJANGO, Method.ZERO_CODE);
        assertEquals("0.64b0", python.components().getFirst().version());

        var php = recipe(Language.PHP, Framework.PHP_GENERIC, Method.ZERO_CODE);
        assertEquals("1.5.0", php.components().getFirst().version());
        assertEquals(
                List.of("1.19.0", "1.7.0", "1.86.1", "1.4.0", "1.86.1", "1.5.0"),
                php.components().getFirst().dependencies().stream().map(dependency -> dependency.version()).toList());
        assertTrue(php.components().getFirst().dependencies().stream()
                .allMatch(dependency -> dependency.official() && !dependency.bundledWithHertzBeat()));

        var phpLaravel = recipe(Language.PHP, Framework.LARAVEL, Method.ZERO_CODE);
        assertTrue(phpLaravel.components().getFirst().dependencies().stream()
                .anyMatch(dependency -> dependency.name().endsWith("auto-laravel")
                        && "1.12.0".equals(dependency.version())));

        var goSdk = recipe(Language.GO, Framework.GO_GENERIC, Method.SDK);
        assertEquals("1.48.0", goSdk.components().getFirst().version());
        assertEquals(Capability.SUPPORTED, goSdk.signals().metrics());
        assertEquals(Capability.SUPPORTED, goSdk.signals().logs());
        assertEquals(Capability.SUPPORTED, goSdk.signals().traces());
        assertEquals(
                List.of("1.48.0", "0.73.0", "1.48.0"),
                goSdk.components().getFirst().dependencies().stream().map(dependency -> dependency.version()).toList());

        var goEbpf = recipe(Language.GO, Framework.GO_GENERIC, Method.EBPF);
        assertEquals(Capability.UNSUPPORTED, goEbpf.signals().metrics());
        assertEquals(Capability.UNSUPPORTED, goEbpf.signals().logs());
        assertEquals(Capability.PREVIEW, goEbpf.signals().traces());
        assertTrue(goEbpf.preview());

        var generic = recipe(Language.GENERIC, Framework.GENERIC, Method.SDK);
        assertEquals(ComponentVersionPolicy.LANGUAGE_SPECIFIC, generic.components().getFirst().versionPolicy());
        assertNull(generic.components().getFirst().version());
    }

    @Test
    void publishesOfficialSourceAndLicenseWithoutBundlingForEverySelectableMethod() {
        recipes.stream()
                .forEach(method -> {
                    var component = method.components().getFirst();
                    assertTrue(component.official(), component.name());
                    assertOfficialSource(component.sourceUrl(), component.name());
                    assertEquals("Apache-2.0", component.license(), component.name());
                    assertFalse(component.bundledWithHertzBeat(), component.name());
                    component.dependencies().forEach(dependency -> {
                        assertTrue(dependency.official(), dependency.name());
                        assertOfficialSource(dependency.sourceUrl(), dependency.name());
                        assertEquals("Apache-2.0", dependency.license(), dependency.name());
                        assertFalse(dependency.bundledWithHertzBeat(), dependency.name());
                    });
                });
    }

    private void assertOfficialSource(String sourceUrl, String name) {
        URI source = URI.create(sourceUrl);
        assertEquals("https", source.getScheme(), name);
        assertTrue(OFFICIAL_SOURCE_HOSTS.contains(source.getHost()), sourceUrl);
    }

    private static Stream<SignalScenario> officialSignalMatrix() {
        return Stream.of(
                signal("java", Language.JAVA, Framework.SPRING_BOOT, Method.ZERO_CODE,
                        Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED),
                signal("dotnet", Language.DOTNET, Framework.ASPNET_CORE, Method.ZERO_CODE,
                        Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED),
                signal("node", Language.NODEJS, Framework.EXPRESS, Method.ZERO_CODE,
                        Capability.SUPPORTED, Capability.UNSUPPORTED, Capability.SUPPORTED),
                signal("django", Language.PYTHON, Framework.DJANGO, Method.ZERO_CODE,
                        Capability.SUPPORTED, Capability.PREVIEW, Capability.SUPPORTED),
                signal("flask", Language.PYTHON, Framework.FLASK, Method.ZERO_CODE,
                        Capability.SUPPORTED, Capability.PREVIEW, Capability.SUPPORTED),
                signal("php", Language.PHP, Framework.PHP_GENERIC, Method.ZERO_CODE,
                        Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.SUPPORTED),
                signal("go-sdk", Language.GO, Framework.GO_GENERIC, Method.SDK,
                        Capability.SUPPORTED, Capability.SUPPORTED, Capability.SUPPORTED),
                signal("go-ebpf-wip", Language.GO, Framework.GO_GENERIC, Method.EBPF,
                        Capability.UNSUPPORTED, Capability.UNSUPPORTED, Capability.PREVIEW),
                signal("generic-sdk-selection", Language.GENERIC, Framework.GENERIC, Method.SDK,
                        Capability.PREVIEW, Capability.PREVIEW, Capability.PREVIEW));
    }

    private static Stream<SupportScenario> environmentAndPlatformMatrix() {
        List<Environment> portableEnvironments = List.of(
                Environment.VM, Environment.DOCKER, Environment.KUBERNETES);
        List<Platform> linuxPlatforms = List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64);
        return Stream.of(
                support("java-spring", Language.JAVA, Framework.SPRING_BOOT, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("java-jar", Language.JAVA, Framework.JAVA_JAR, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("dotnet", Language.DOTNET, Framework.ASPNET_CORE, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("node", Language.NODEJS, Framework.NODEJS, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("express", Language.NODEJS, Framework.EXPRESS, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("django", Language.PYTHON, Framework.DJANGO, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("flask", Language.PYTHON, Framework.FLASK, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("php", Language.PHP, Framework.PHP_GENERIC, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("laravel", Language.PHP, Framework.LARAVEL, Method.ZERO_CODE,
                        portableEnvironments, linuxPlatforms),
                support("go-sdk", Language.GO, Framework.GO_GENERIC, Method.SDK,
                        portableEnvironments, linuxPlatforms),
                support("go-ebpf", Language.GO, Framework.GO_GENERIC, Method.EBPF,
                        portableEnvironments, List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64)),
                support("generic", Language.GENERIC, Framework.GENERIC, Method.SDK,
                        portableEnvironments, linuxPlatforms));
    }

    private static SignalScenario signal(
            String name,
            Language language,
            Framework framework,
            Method method,
            Capability metrics,
            Capability logs,
            Capability traces) {
        return new SignalScenario(name, language, framework, method, metrics, logs, traces);
    }

    private static SupportScenario support(
            String name,
            Language language,
            Framework framework,
            Method method,
            List<Environment> environments,
            List<Platform> platforms) {
        return new SupportScenario(name, language, framework, method, environments, platforms);
    }

    private record SignalScenario(
            String name,
            Language language,
            Framework framework,
            Method method,
            Capability metrics,
            Capability logs,
            Capability traces) {
        @Override
        public String toString() {
            return name;
        }
    }

    private record SupportScenario(
            String name,
            Language language,
            Framework framework,
            Method method,
            List<Environment> environments,
            List<Platform> platforms) {
        @Override
        public String toString() {
            return name;
        }
    }
}
