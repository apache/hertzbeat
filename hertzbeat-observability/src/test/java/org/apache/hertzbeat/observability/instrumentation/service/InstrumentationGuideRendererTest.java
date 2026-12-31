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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.guide.InstrumentationGuideAdapterRegistry;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Launch;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Availability;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Gateway;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeEndpoint;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationApplicationGuideV2Adapter;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationCatalogV2Service;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationGuideV2Renderer;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationIntakeProfileV2Service;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

class InstrumentationGuideRendererTest {

    private static final String TOKEN_PLACEHOLDER = "${HERTZBEAT_TOKEN}";
    private static final String PROFILE_ID = "collector:east";
    private static final String CLEAR_OVERRIDES = Stream.of("TRACES", "METRICS", "LOGS")
            .map(signal -> "OTEL_EXPORTER_OTLP_" + signal + "_")
            .map(key -> "unset " + key + "ENDPOINT " + key + "PROTOCOL " + key + "HEADERS\n")
            .collect(Collectors.joining());
    private final InstrumentationCatalogService applications = new InstrumentationCatalogService();
    private final InstrumentationCatalogV2Service catalog = new InstrumentationCatalogV2Service(applications);

    @ParameterizedTest(name = "{0}")
    @MethodSource("renderScenarios")
    void rendersOfficialMatrixWithoutFabricatedInstallScripts(RenderScenario scenario) {
        var recipe = applications.applicationRecipes().stream().filter(item -> item.language() == scenario.language()
                && item.framework() == scenario.framework() && item.method() == scenario.method()).findFirst().orElseThrow();
        var guide = renderer(OtlpTransport.HTTP_PROTOBUF).render(request(recipe, scenario.environment(), scenario.platform()));
        String rendered = guide.blocks().stream().map(block -> switch (block.type()) {
            case NOTE -> block.bodyKey();
            case LINK -> block.href();
            default -> block.content() == null ? "" : block.content();
        }).collect(Collectors.joining("\n"));
        for (String expected : scenario.expectedContent()) {
            assertTrue(rendered.contains(expected), () -> scenario.name() + " missing: " + expected);
        }
        for (String forbidden : scenario.forbiddenContent()) {
            assertFalse(rendered.contains(forbidden), () -> scenario.name() + " must not contain: " + forbidden);
        }
        assertEquals(TOKEN_PLACEHOLDER, guide.secretPlaceholders().get("authorizationToken").marker());
        assertTrue(rendered.contains(TOKEN_PLACEHOLDER));
        assertFalse(rendered.contains("Bearer secret"));
        assertFalse(rendered.contains(". ./otel-dotnet-auto-instrument.sh"));
    }

    @Test
    void showsCompleteLinuxExamplesWithTheChosenServiceAndNoFixtureVariables() {
        for (var recipe : applications.applicationRecipes()) {
            if (!Set.of("java_java_jar_zero_code", "java_spring_boot_zero_code", "dotnet_aspnet_core_zero_code",
                    "nodejs_nodejs_zero_code", "nodejs_express_zero_code", "go_go_generic_sdk",
                    "php_php_generic_zero_code", "php_laravel_zero_code").contains(recipe.id())) {
                continue;
            }
            if (recipe.language() != Language.GO) {
                var direct = renderer(OtlpTransport.HTTP_PROTOBUF).render(request(recipe, Environment.VM, Platform.LINUX_ARM64));
                assertTrue(direct.blocks().stream().noneMatch(b -> b.id().startsWith("example_")), recipe.id());
            }
            String entry = switch (recipe.language()) {
                case JAVA -> "checkout.jar";
                case NODEJS -> "checkout.js";
                case PHP -> "orders.php";
                case DOTNET -> "Application.dll";
                default -> null;
            };
            var guide = entry == null ? renderer(OtlpTransport.HTTP_PROTOBUF).render(request(recipe, Environment.VM, Platform.LINUX_ARM64))
                    : sample(recipe, entry);
            assertTrue(guide.blocks().stream().noneMatch(b -> b.id().startsWith("start_script_")), recipe.id());
            String example = block(guide.blocks(), "example_source").content();
            if (recipe.language() == Language.JAVA) {
                assertTrue(block(guide.blocks(), "example_setup").content().contains("sha256sum -c -"));
            }
            assertTrue(example.contains("OTEL_SERVICE_NAME"), recipe.id());
            assertFalse(example.contains("CASE_MARKER"), recipe.id());
            assertFalse(example.contains("FRAMEWORK"), recipe.id());
            assertTrue(guide.blocks().stream().anyMatch(b -> "example_setup".equals(b.id())), recipe.id());
            assertTrue(guide.blocks().stream().noneMatch(b -> b.id().startsWith("container_")), recipe.id());
        }
    }

    private RenderResponse sample(RecipeOption recipe, String entrypoint) {
        return renderer(OtlpTransport.HTTP_PROTOBUF).render(new RenderRequest(2, SourceKind.APPLICATION, recipe.id(),
                recipe.language(), recipe.framework(), recipe.method(), Environment.VM, Platform.LINUX_ARM64, PROFILE_ID,
                new ServiceIdentity("checkout-api", "commerce", "prod"),
                new Setup(null, entrypoint, null, new Launch("sample", null, null, null), null)));
    }

    @Test
    void cannotBuildAnExampleInsideAnExistingProjectOrUseItForAnUnsupportedRecipe() {
        for (String id : List.of("java_spring_boot_zero_code", "php_php_generic_zero_code")) {
            var recipe = catalog.requireRecipe(SourceKind.APPLICATION, id);
            String path = id.startsWith("java") ? "build/checkout.jar" : "bin/orders.php";
            assertThrows(InstrumentationV2RequestException.class, () -> sample(recipe, path));
            assertThrows(InstrumentationV2RequestException.class, () -> sample(recipe, null));
            var direct = renderer(OtlpTransport.HTTP_PROTOBUF).render(request(recipe, Environment.VM, Platform.LINUX_ARM64, path));
            assertTrue(direct.blocks().stream().noneMatch(b -> b.id().startsWith("example_")));
            assertTrue(block(direct.blocks(), "start_start_command").content().contains(path));
        }
        var flask = catalog.requireRecipe(SourceKind.APPLICATION, "python_flask_zero_code");
        assertThrows(InstrumentationV2RequestException.class, () -> sample(flask, "app.py"));
    }

    @Test
    @EnabledOnOs(OS.LINUX)
    void shellDoesNotSendNewCredentialsToAnInheritedSignalEndpoint() throws IOException, InterruptedException {
        var recipe = catalog.requireRecipe(SourceKind.APPLICATION, "java_spring_boot_zero_code");
        var guide = renderer(OtlpTransport.HTTP_PROTOBUF).render(request(recipe, Environment.VM, Platform.LINUX_ARM64));
        String script = block(guide.blocks(), "configure_exporter").content().replace(TOKEN_PLACEHOLDER, "example");
        var builder = new ProcessBuilder("/bin/sh", "-ec", script + """

                test "$OTEL_SERVICE_NAME" = checkout-api
                test "$OTEL_EXPORTER_OTLP_ENDPOINT" = https://east.example.test:4318
                test "$OTEL_EXPORTER_OTLP_PROTOCOL" = http/protobuf
                test "$OTEL_EXPORTER_OTLP_HEADERS" = Authorization=Bearer%20example
                test "$OTEL_PROPAGATORS" = tracecontext,b3
                ! env | grep -E '^OTEL_EXPORTER_OTLP_(TRACES|METRICS|LOGS)_(ENDPOINT|PROTOCOL|HEADERS)='
                """);
        var env = builder.environment();
        env.clear();
        env.put("OTEL_PROPAGATORS", "tracecontext,b3");
        for (String signal : List.of("TRACES", "METRICS", "LOGS")) {
            String key = "OTEL_EXPORTER_OTLP_" + signal + "_";
            env.put(key + "ENDPOINT", "https://previous.example.test");
            env.put(key + "PROTOCOL", "grpc");
            env.put(key + "HEADERS", "Authorization=previous");
        }
        assertEquals(0, builder.start().waitFor());
    }

    @Test
    void clearsPreviousShellAttributesAndBearerWhenTheNextGuideOmitsThem() {
        var authenticated = profile(List.of(OtlpTransport.HTTP_PROTOBUF));
        var external = new IntakeProfile("external-none", IntakeKind.EXTERNAL_OTEL_COLLECTOR,
                Availability.AVAILABLE, Gateway.EXTERNAL, authenticated.supportedTransports(),
                authenticated.endpoints(), Authentication.NONE, null, null, null);
        var renderer = new InstrumentationGuideV2Renderer(
                catalog, new InstrumentationIntakeProfileV2Service(() -> List.of(external)),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        for (var launch : List.of(new Launch("script", "start.sh", null, null),
                new Launch("systemd", "orders.service", null, null))) {
            var guide = renderer.render(new RenderRequest(2, SourceKind.APPLICATION, "java_spring_boot_zero_code",
                    null, null, null, Environment.VM, Platform.LINUX_ARM64, external.id(),
                    new ServiceIdentity("orders", null, null), new Setup(null, null, null, launch, null)));
            var exporter = block(guide.blocks(), "configure_exporter");
            assertFalse(exporter.content().contains("OTEL_EXPORTER_OTLP_HEADERS="));
            assertFalse(exporter.content().contains("OTEL_RESOURCE_ATTRIBUTES="));
            assertTrue(exporter.placeholders().isEmpty());
            if ("script".equals(launch.mode())) {
                assertTrue(exporter.content().startsWith("unset OTEL_EXPORTER_OTLP_HEADERS\nunset OTEL_RESOURCE_ATTRIBUTES\n"
                        + CLEAR_OVERRIDES + "export "));
            } else {
                assertFalse(exporter.content().contains("unset "));
                assertTrue(block(guide.blocks(), "configure_launcher").content().contains("UnsetEnvironment=OTEL_RESOURCE_ATTRIBUTES"));
            }
        }
    }

    @Test
    void rendersEveryApplicationForEachSupportedRuntimeAndTransport() {
        for (var transports : List.of(
                List.of(OtlpTransport.HTTP_PROTOBUF),
                List.of(OtlpTransport.GRPC),
                List.of(OtlpTransport.GRPC, OtlpTransport.HTTP_PROTOBUF))) {
            var renderer = renderer(transports.toArray(OtlpTransport[]::new));
            boolean http = transports.contains(OtlpTransport.HTTP_PROTOBUF);
            for (var recipe : applications.applicationRecipes()) {
                for (var environment : recipe.environments()) {
                    for (var platform : recipe.platforms()) {
                        var response = renderer.render(request(recipe, environment, platform));
                        var blocks = response.blocks();
                        var exporter = block(blocks, "configure_exporter");
                        assertEquals(recipe.id(), response.recipeId());
                        assertEquals(recipe.signals().forRuntime(recipe.language(), environment, platform), response.signals());
                        assertEquals(List.of("authorizationToken"), exporter.placeholders());
                        assertEquals(BlockType.ENVIRONMENT, exporter.type());
                        assertEquals(Set.of("authorizationToken"), response.secretPlaceholders().keySet());
                        assertEquals(1, blocks.stream().filter(b -> !b.placeholders().isEmpty()).count());
                        assertTrue(exporter.content().contains("Authorization=Bearer%20" + TOKEN_PLACEHOLDER));
                        assertTrue(exporter.content().contains("OTEL_SERVICE_NAME=checkout-api"));
                        assertTrue(exporter.content().contains("service.namespace=commerce"));
                        assertTrue(exporter.content().contains("deployment.environment.name=prod"));
                        assertTrue(exporter.content().contains("hertzbeat.collector.id=east"));
                        boolean host = environment == Environment.VM;
                        boolean terminal = host || recipe.method() == Method.EBPF;
                        String quote = terminal ? "'" : "";
                        assertEquals(terminal ? "bash" : "dotenv", exporter.language());
                        assertEquals(terminal ? "instrumentation.location.application_host" : "instrumentation.location.container_definition",
                                exporter.executionLocationKey());
                        String prefix = terminal ? "export " : "";
                        boolean django = recipe.framework() == Framework.DJANGO;
                        String content = exporter.content();
                        if (terminal) {
                            assertTrue(content.startsWith(CLEAR_OVERRIDES), recipe.id());
                            content = content.substring(CLEAR_OVERRIDES.length());
                        }
                        assertTrue(content.lines().allMatch(line -> line.startsWith(prefix + "OTEL_")
                                || django && line.startsWith(prefix + "DJANGO_SETTINGS_MODULE=")));
                        assertEquals(django, exporter.content().contains("DJANGO_SETTINGS_MODULE="));
                        assertTrue(exporter.content().contains("OTEL_EXPORTER_OTLP_ENDPOINT=" + quote + "https://east.example.test:"
                                + (http ? 4318 : 4317) + quote));
                        assertTrue(exporter.content().contains("OTEL_EXPORTER_OTLP_PROTOCOL=" + quote
                                + (http ? "http/protobuf" : "grpc") + quote));
                        assertEquals(host && recipe.language() == Language.JAVA,
                                blocks.stream().anyMatch(b -> "start_script_persistent".equals(b.id())), recipe.id());
                        if (!terminal) {
                            assertFalse(exporter.content().contains("'"));
                            assertTrue(blocks.stream().noneMatch(b -> b.id().startsWith("start_script_")));
                        }
                        assertEquals(host ? List.of("install", "configure", "start", "disable")
                                        : List.of("install", "configure", "start", "container", "disable"),
                                blocks.stream().map(GuideBlock::id)
                                        .filter(id -> !id.equals("official_source") && !id.equals("validate_signals"))
                                        .filter(id -> !id.startsWith("example_"))
                                        .map(id -> id.substring(0, id.indexOf('_'))).distinct().toList());
                        if (recipe.language() == Language.JAVA) {
                            assertJavaAgentPaths(blocks, host);
                        }
                    }
                }
            }
        }
    }

    @Test
    void keepsTheRestartConfigurationInOneServiceDirectory() {
        var recipe = applications.applicationRecipes().stream().filter(item -> "java_spring_boot_zero_code".equals(item.id()))
                .findFirst().orElseThrow();
        var request = new RenderRequest(2, SourceKind.APPLICATION, recipe.id(), recipe.language(), recipe.framework(), recipe.method(),
                Environment.VM, Platform.LINUX_ARM64, PROFILE_ID, new ServiceIdentity("shop/../orders", "commerce", "prod"), null);
        var guide = renderer(OtlpTransport.HTTP_PROTOBUF).render(request);
        assertTrue(block(guide.blocks(), "start_script_persistent").content()
                .startsWith("otel_dir=\"$HOME/.config/hertzbeat/shop@..@orders/"));
        assertTrue(block(guide.blocks(), "configure_exporter").content().contains("shop/../orders"));
    }

    private void assertJavaAgentPaths(List<GuideBlock> blocks, boolean host) {
        assertTrue(block(blocks, "install_install_and_verify_command").content().contains("-o opentelemetry-javaagent.jar"));
        String start = block(blocks, "start_start_command").content();
        if (host) {
            assertEquals("java -javaagent:./opentelemetry-javaagent.jar -jar application.jar", start);
            var script = block(blocks, "start_script_command");
            assertEquals(BlockType.COMMAND, script.type());
            assertEquals("bash", script.language());
            assertTrue(script.placeholders().isEmpty());
            assertEquals("JAVA_TOOL_OPTIONS=\"${JAVA_TOOL_OPTIONS:-} '-javaagent:$PWD/opentelemetry-javaagent.jar'\" ./start.sh",
                    script.content());
            var persistent = block(blocks, "start_script_persistent");
            assertEquals(BlockType.CODE, persistent.type());
            assertTrue(persistent.placeholders().isEmpty());
            assertTrue(persistent.content().contains("$HOME/.config/hertzbeat/checkout-api"));
            assertTrue(persistent.content().contains(". \"$otel_dir/otel.env\""));
            assertTrue(persistent.content().contains("-javaagent:$otel_dir/opentelemetry-javaagent.jar"));
            assertFalse(persistent.content().contains("Authorization"));
            assertTrue(blocks.stream().noneMatch(b -> b.id().startsWith("example_")));
            return;
        }
        assertTrue(blocks.stream().noneMatch(b -> b.id().startsWith("start_script_")));
        assertEquals("java -jar application.jar", start);
        String container = block(blocks, "container_container_config").content();
        assertTrue(container.contains("COPY opentelemetry-javaagent.jar /opt/opentelemetry-javaagent.jar"));
        assertTrue(container.contains("JAVA_TOOL_OPTIONS=-javaagent:/opt/opentelemetry-javaagent.jar"));
    }

    private GuideBlock block(List<GuideBlock> blocks, String id) {
        return blocks.stream().filter(block -> id.equals(block.id())).findFirst().orElseThrow();
    }

    @Test
    void integratesBusinessOperationsWithoutInstallingOrRunningSampleApplications() {
        for (String id : List.of("ruby_sdk", "rust_sdk", "elixir_sdk", "swift_sdk")) {
            var integrated = plan(id, Environment.VM, new Launch("integrate", null, null, null));
            var selected = integrated.stream().filter(b -> b.id().startsWith("sdk_")).toList();
            boolean target = id.equals("swift_sdk") || id.equals("elixir_sdk");
            assertEquals(target ? List.of("sdk_setup", "sdk_target", "sdk_example", "sdk_call")
                    : List.of("sdk_setup", "sdk_example", "sdk_call"), selected.stream().map(GuideBlock::id).toList(), id);
            assertTrue(selected.stream().allMatch(b -> b.type() == BlockType.CODE && b.placeholders().isEmpty()), id);
            var setup = block(integrated, "sdk_setup").content();
            var component = catalog.requireRecipe(SourceKind.APPLICATION, id).components().getFirst();
            assertTrue(setup.contains(component.version()), id);
            component.dependencies().forEach(d -> assertTrue(setup.contains(d.version()), d.name()));
            var source = block(integrated, "sdk_example").content();
            assertTrue(source.contains("reserveStock"), id);
            assertEquals(!id.equals("elixir_sdk"), source.contains("Started reserveStock"), id);
            assertEquals(!id.equals("elixir_sdk"), source.contains("hertzbeat_operation_calls"), id);
            assertTrue(block(integrated, "sdk_call").content().contains("trace-id "), id);
            var code = selected.stream().map(GuideBlock::content).collect(Collectors.joining());
            for (String demo : List.of("checkout", "gem install", "fn main(", "[package]", "Mix.Project",
                    "__FILE__", "__ENV__.file", "src/main.rs", "main.swift", "let package = Package(")) {
                assertFalse(code.contains(demo), id + " leaked the sample into the project: " + demo);
            }
            var sample = plan(id, Environment.VM, null);
            assertTrue(block(sample, "sdk_example").content().contains("checkout"), id);
            assertTrue(sample.stream().noneMatch(b -> b.id().equals("sdk_call") || b.id().equals("sdk_target")), id);
        }
    }

    @Test
    void wiresOnlyTheSelectedHeadersAndRegistersTheSwiftProjectCounter() {
        var authenticated = profile(List.of(OtlpTransport.HTTP_PROTOBUF));
        var external = new IntakeProfile("external-none", IntakeKind.EXTERNAL_OTEL_COLLECTOR,
                Availability.AVAILABLE, Gateway.EXTERNAL, authenticated.supportedTransports(),
                authenticated.endpoints(), Authentication.NONE, null, null, null);
        var renderer = new InstrumentationGuideV2Renderer(
                catalog, new InstrumentationIntakeProfileV2Service(() -> List.of(authenticated, external)),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        Set<String> projects = new HashSet<>();
        for (var profile : List.of(authenticated, external)) {
            var launch = new Launch("integrate", null, null, null);
            var guide = renderer.render(new RenderRequest(2, SourceKind.APPLICATION, "swift_sdk", null, null, null,
                    Environment.VM, Platform.LINUX_ARM64, profile.id(), new ServiceIdentity("stock", "inventory", "test"),
                    new Setup(null, null, null, launch, null)));
            var example = block(guide.blocks(), "sdk_example").content();
            boolean bearer = profile.authentication() == Authentication.BEARER_TOKEN;
            projects.add(example);
            assertTrue(example.contains("let headers = pairs(\"OTEL_EXPORTER_OTLP_HEADERS\")"));
            assertFalse(example.contains("missingHeaders"));
            String config = block(guide.blocks(), "configure_exporter").content();
            assertEquals(bearer, config.contains(TOKEN_PLACEHOLDER));
            assertEquals(!bearer, config.startsWith("unset OTEL_EXPORTER_OTLP_HEADERS\n"));
            assertTrue(example.contains(".registerView(selector: selector"));
            for (String signal : List.of("metrics", "logs", "traces")) {
                assertTrue(example.contains("appendingPathComponent(\"v1/" + signal + "\"), envVarHeaders: headers)"));
            }
        }
        assertEquals(1, projects.size());
    }

    @Test
    void rejectsInvalidIntakesBeforeRendering() {
        assertThrows(IllegalArgumentException.class,
                () -> IntakeEndpoint.fromUrl("http://token@collector.internal:4317?authorization=secret"));
        assertThrows(IllegalArgumentException.class, () -> profile(List.of()));
    }

    @Test
    void rendersTheSelectedApplicationPathAndRejectsShellSyntaxOrTheWrongPathKind() {
        var renderer = renderer(OtlpTransport.HTTP_PROTOBUF);
        for (var recipe : applications.applicationRecipes()) {
            boolean ebpf = recipe.method() == Method.EBPF;
            if (!ebpf && recipe.language() != Language.PYTHON) {
                continue;
            }
            var path = ebpf ? "/opt/shop/bin/worker-1" : "orders/run.py";
            var guide = renderer.render(request(recipe, Environment.VM, Platform.LINUX_ARM64, path));
            String start = block(guide.blocks(), ebpf ? "start_preview_start_command" : "start_start_command").content();
            assertTrue(start.contains(ebpf ? "OTEL_GO_AUTO_TARGET_EXE=" + path : "python " + path));
            for (String unsafe : List.of("", "a;b.py", "/var/../src", "/opt/bin/$(id)", "/opt//shop", "x.py\\n", "run.sh",
                    ebpf ? "worker.py" : "/opt/app.py", "a".repeat(257))) {
                var invalid = request(recipe, Environment.VM, Platform.LINUX_ARM64, unsafe);
                assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(invalid));
            }
            if (ebpf) {
                var missing = request(recipe, Environment.VM, Platform.LINUX_ARM64, null);
                assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(missing));
            } else if (recipe.framework() == Framework.DJANGO) {
                var manage = request(recipe, Environment.VM, Platform.LINUX_ARM64, "project/manage.py");
                assertEquals("cd project && opentelemetry-instrument --logs_exporter otlp python manage.py runserver --noreload",
                        block(renderer.render(manage).blocks(), "start_start_command").content());
            }
        }
    }

    @Test
    void sameAccountCanRestartNamesakesWithoutSharingTheirPrivateConfiguration() {
        var launch = new Launch("script", "bin/run-orders.sh", null, null);
        var identities = List.of(
                new ServiceIdentity("orders", "shop", "staging", "a", null),
                new ServiceIdentity("orders", "shop", "staging", "b", null),
                new ServiceIdentity("orders", "shop", "production", "a", null),
                new ServiceIdentity("orders", "logistics", "staging", "a", null),
                new ServiceIdentity("orders", null, null, null, null));
        for (var id : List.of("java_spring_boot_zero_code", "cpp_sdk")) {
            var paths = new HashSet<String>();
            var recipe = catalog.requireRecipe(SourceKind.APPLICATION, id);
            for (var identity : identities) {
                var request = new RenderRequest(2, SourceKind.APPLICATION, id, recipe.language(), recipe.framework(), recipe.method(),
                        Environment.VM, Platform.LINUX_ARM64, PROFILE_ID, identity, new Setup(null, null, null, launch, null));
                var http = renderer(OtlpTransport.HTTP_PROTOBUF);
                var blocks = http.render(request).blocks();
                String line = block(blocks, "configure_private_file").content().lines()
                        .map(String::strip).filter(s -> s.startsWith("dir=")).findFirst().orElseThrow();
                assertTrue(paths.add(line), "Private configuration directory reused for " + identity);
                assertTrue(block(blocks, "configure_launcher").content().startsWith("otel_" + line + "\n"));
                assertEquals(block(blocks, "configure_launcher"), block(http.render(request).blocks(), "configure_launcher"));
                assertTrue(line.startsWith("dir=\"$HOME/.config/hertzbeat/orders/"));
                assertFalse(line.contains(".."));
            }
        }
    }

    @Test
    void existingScriptAndSystemServiceNeverStartAnotherJar() {
        String id = "java_spring_boot_zero_code";
        var script = plan(id, Environment.VM, new Launch("script", "bin/run-orders.sh", null, null));
        assertTrue(block(script, "send_launch").content().contains("./bin/run-orders.sh"));
        assertTrue(block(script, "configure_launcher").content().contains("${JAVA_TOOL_OPTIONS:-}"));
        assertTrue(block(script, "configure_launcher").content().contains("$otel_dir/otel.env"));
        assertTrue(block(script, "configure_launcher").content().contains("$otel_dir/opentelemetry-javaagent.jar"));
        var unit = plan(id, Environment.VM, new Launch("systemd", "orders.service", null, null));
        assertTrue(block(unit, "send_launch").content().contains("restart orders.service"));
        assertTrue(block(unit, "configure_launcher").content().contains("EnvironmentFile=/etc/hertzbeat/orders.service/otel.env"));
        var env = block(unit, "configure_exporter");
        assertEquals("dotenv", env.language());
        assertTrue(env.content().contains("JAVA_TOOL_OPTIONS=-javaagent:/etc/hertzbeat/orders.service/"));
        assertFalse(env.content().contains("export "));
        for (var guide : List.of(script, unit)) {
            assertTrue(guide.stream().noneMatch(b -> b.id().startsWith("example_") || b.id().startsWith("start_script_")
                    || b.content() != null && b.content().contains("application.jar")));
            assertEquals(List.of("authorizationToken"), block(guide, "configure_exporter").placeholders());
            assertTrue(guide.stream().filter(b -> b.content() != null && !b.id().equals("configure_exporter"))
                    .noneMatch(b -> b.content().contains(TOKEN_PLACEHOLDER)));
        }
    }

    @Test
    void instrumentsAnExistingCppTargetWithoutReplacingTheMainProgram() {
        var guide = plan("cpp_sdk", Environment.VM, new Launch("integrate", "inventory-api", null, null));
        String link = block(guide, "cpp_link").content();
        assertTrue(link.contains("target_link_libraries(inventory-api PRIVATE"));
        assertTrue(link.contains("opentelemetry-cpp::otlp_http_log_record_exporter"));
        assertFalse(link.contains("add_executable("));
        assertTrue(block(guide, "cpp_header").content().contains("~Operation()"));
        assertTrue(block(guide, "cpp_include").content().contains("hertzbeat_otel.hpp"));
        assertTrue(block(guide, "cpp_operation").content().contains("__func__"));
        assertTrue(block(guide, "cpp_build").content().contains("--target inventory-api"));
        assertTrue(block(guide, "cpp_build").content().contains("-DCMAKE_PREFIX_PATH="));
        assertTrue(block(guide, "cpp_install").content().contains("-DOTELCPP_WITH_OTLP_HTTP=ON"));
        assertTrue(guide.stream().noneMatch(b -> b.id().startsWith("sdk_") || b.content() != null
                && (b.content().contains("checkout.cc") || b.content().contains("int main("))));
        assertTrue(guide.stream().filter(b -> b.id().startsWith("cpp_")).allMatch(b -> b.placeholders().isEmpty()));
        assertEquals(List.of("authorizationToken"), block(guide, "configure_exporter").placeholders());
        for (String target : List.of("", "inventory;echo", "-n", "x\ny", ".", "bad(target)", "${DIR}", "a/b", "test api")) {
            assertThrows(InstrumentationV2RequestException.class, () ->
                    plan("cpp_sdk", Environment.VM, new Launch("integrate", target, null, null)));
        }
        assertThrows(InstrumentationV2RequestException.class, () ->
                plan("cpp_sdk", Environment.VM, new Launch("integrate", null, null, null)));
        assertThrows(InstrumentationV2RequestException.class, () ->
                plan("ruby_sdk", Environment.VM, new Launch("integrate", "a", null, null)));
    }

    @Test
    void onlyInstallGoDependenciesWhenWorkingWithSourceCode() {
        String id = "go_go_generic_sdk";
        var integrate = plan(id, Environment.VM, new Launch("integrate", null, null, null));
        assertTrue(block(integrate, "install_install_command").content().startsWith("go get "));
        String source = block(integrate, "start_sdk_initialization").content();
        assertTrue(source.startsWith("package main\n"));
        assertFalse(source.contains("func main("));
        assertTrue(source.contains("autoexport.NewSpanExporter(ctx)"));
        assertTrue(source.contains("hertzbeat_operation_calls"));
        assertTrue(source.contains("runtime.Caller(1)"));
        assertTrue(source.contains("Emit(ctx, record)"));
        assertFalse(source.contains("log.Fatal"));
        assertEquals("defer startTelemetry()()", block(integrate, "start_application_startup").content());
        assertEquals("defer observeOperation()()", block(integrate, "go_operation").content());
        assertTrue(integrate.stream().filter(b -> b.content() != null && !b.id().equals("configure_exporter"))
                .noneMatch(b -> b.content().contains(TOKEN_PLACEHOLDER)));
        assertTrue(integrate.stream().noneMatch(b -> b.id().startsWith("example_")));
        for (var launch : List.of(new Launch("script", "start.sh", null, null),
                new Launch("systemd", "orders.service", null, null))) {
            var guide = plan(id, Environment.VM, launch);
            assertTrue(guide.stream().noneMatch(b -> b.id().startsWith("install_")
                    || b.id().startsWith("example_") || b.id().startsWith("start_")));
            assertTrue(block(guide, "configure_exporter").content().contains("OTEL_EXPORTER_OTLP_ENDPOINT="));
            assertTrue(block(guide, "send_launch").content().contains(launch.target()));
        }
    }

    @Test
    void goImagesKeepTheOriginalMainPackageAndBuildCommand() {
        String id = "go_go_generic_sdk";
        var host = plan(id, Environment.VM, new Launch("integrate", null, null, null));
        for (var launch : List.of(new Launch("docker", "inventory:1.0", null, null),
                new Launch("compose", "inventory", null, null))) {
            var container = plan(id, Environment.DOCKER, launch);
            for (String step : List.of("install_install_command", "start_sdk_initialization",
                    "start_application_startup", "go_operation")) {
                assertEquals(block(host, step).content(), block(container, step).content());
            }
            assertTrue(container.stream().noneMatch(b -> b.id().equals("configure_image")
                    || b.content() != null && b.content().contains("cmd/application")));
            assertEquals("dotenv", block(container, "configure_exporter").language());
            assertTrue(block(container, "send_" + launch.mode()).content().contains(launch.target()));
        }
    }

    @Test
    void rejectsIrrelevantOrUnsafeLaunchParameters() {
        String id = "java_spring_boot_zero_code";
        for (Launch launch : List.of(new Launch("script", "../run.sh", null, null),
                new Launch("script", "/etc/x", null, null), new Launch("script", "x.sh;id", null, null),
                new Launch("systemd", "-t", null, null), new Launch("systemd", "db.service\nbad", null, null),
                new Launch("script", "start.sh", "prod", null), new Launch("pm2", "npm", null, null),
                new Launch("docker", "web", null, null), new Launch(null, null, null, null))) {
            assertThrows(InstrumentationV2RequestException.class, () -> plan(id, Environment.VM, launch));
        }
    }

    @Test
    void keepsHyphenatedKubernetesWorkloadNamesDistinct() {
        var first = new Launch("kubernetes", "orders-api", "test-only", "worker");
        var second = new Launch("kubernetes", "orders", "test-only", "api-worker");
        for (var launch : List.of(first, second)) {
            var guide = plan("java_spring_boot_zero_code", Environment.KUBERNETES, launch);
            String command = block(guide, "send_kubernetes").content();
            String secret = "hertzbeat-otel." + launch.target() + "." + launch.container() + "." + kubernetesFingerprint(guide);
            assertTrue(command.contains("create secret generic " + secret + " "));
            assertTrue(command.contains("secretKeyRef: {name: " + secret + ", key: OTEL_SERVICE_NAME}"));
            assertFalse(command.contains("otel-orders-api-worker"));
        }
    }

    private String kubernetesFingerprint(List<GuideBlock> guide) {
        String template = block(guide, "configure_exporter").content();
        String fingerprint = org.apache.commons.codec.digest.DigestUtils.sha256Hex(template).substring(0, 16);
        assertTrue(block(guide, "configure_private_file").content().contains("/" + fingerprint + "\""));
        return fingerprint;
    }

    @Test
    void preservesKubernetesRollbackTargetsWhenOnlyExporterValuesChange() {
        var transport = OtlpTransport.HTTP_PROTOBUF;
        var launch = new Launch("kubernetes", "orders", "test-only", "web");
        var initial = new ServiceIdentity("orders", "shop", "prod", "worker", null);
        var secrets = new HashSet<String>();
        var keySets = new HashSet<Set<String>>();
        for (String host : List.of("east", "west")) {
            var profile = new IntakeProfile("server-direct", IntakeKind.SERVER, Availability.AVAILABLE, Gateway.SERVER,
                    List.of(transport), java.util.Map.of(transport, IntakeEndpoint.fromUrl("https://" + host + ".example.test:4318")),
                    "Authorization", null, null);
            var renderer = new InstrumentationGuideV2Renderer(catalog,
                    new InstrumentationIntakeProfileV2Service(() -> List.of(profile)),
                    new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
            for (var service : List.of(initial, new ServiceIdentity("billing", "shop", "prod", "worker", null),
                    new ServiceIdentity("orders", "other", "prod", "worker", null),
                    new ServiceIdentity("orders", "shop", "test", "worker", null),
                    new ServiceIdentity("orders", "shop", "prod", "other", null))) {
                var guide = renderer.render(new RenderRequest(2, SourceKind.APPLICATION, "java_spring_boot_zero_code",
                        null, null, null, Environment.KUBERNETES, Platform.LINUX_AMD64, profile.id(), service,
                        new Setup(null, null, null, launch, null))).blocks();
                String template = block(guide, "configure_exporter").content();
                keySets.add(template.lines().map(line -> line.split("=", 2)[0]).collect(Collectors.toSet()));
                String secret = "hertzbeat-otel.orders.web." + kubernetesFingerprint(guide);
                String command = block(guide, "send_kubernetes").content();
                for (String previous : secrets) {
                    assertFalse(command.contains(previous));
                }
                assertTrue(secrets.add(secret));
                assertTrue(command.contains("create secret generic " + secret + " "));
                assertTrue(command.contains("secretKeyRef: {name: " + secret + ", key: OTEL_SERVICE_NAME}"));
            }
        }
        assertEquals(1, keySets.size());
        assertEquals(10, secrets.size());
    }

    @Test
    void rotatesOnlyKubernetesTokenInPlaceAndRestartsUnchangedTemplate() {
        var launch = new Launch("kubernetes", "orders", "test-only", "web");
        var guide = plan("java_spring_boot_zero_code", Environment.KUBERNETES, launch);
        String template = block(guide, "configure_exporter").content();
        assertTrue(template.contains(TOKEN_PLACEHOLDER));
        String secret = "hertzbeat-otel.orders.web." + kubernetesFingerprint(guide);
        String command = block(guide, "send_kubernetes").content();
        assertTrue(command.contains("create secret generic " + secret + " "));
        assertTrue(command.contains("if [ \"$generation\" = \"$updated\" ]; then\n"
                + "    kubectl -n test-only rollout restart deployment/orders\n  fi"));
        for (String token : List.of("first-placeholder", "second-placeholder")) {
            String copied = template.replace(TOKEN_PLACEHOLDER, token);
            assertTrue(copied.contains(token));
            assertEquals(command, command.replace(TOKEN_PLACEHOLDER, token));
            assertFalse(command.contains(org.apache.commons.codec.digest.DigestUtils.sha256Hex(copied).substring(0, 16)));
        }
    }

    @Test
    void reappliesOnlyCurrentKubernetesExporterKeys() {
        var direct = new IntakeProfile("server-direct", IntakeKind.SERVER, Availability.AVAILABLE, Gateway.SERVER,
                List.of(OtlpTransport.HTTP_PROTOBUF), profile(List.of(OtlpTransport.HTTP_PROTOBUF)).endpoints(),
                "Authorization", null, null);
        var anonymous = new IntakeProfile("external-none", IntakeKind.EXTERNAL_OTEL_COLLECTOR,
                Availability.AVAILABLE, Gateway.EXTERNAL, direct.supportedTransports(), direct.endpoints(),
                Authentication.NONE, null, null, null);
        var renderer = new InstrumentationGuideV2Renderer(catalog,
                new InstrumentationIntakeProfileV2Service(() -> List.of(direct, anonymous)),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        var launch = new Launch("kubernetes", "orders", "test-only", "web");
        var full = new ServiceIdentity("orders", "shop", "prod", "orders-1", null);
        var bare = new ServiceIdentity("orders", null, null);
        var secrets = new HashSet<String>();
        for (var service : List.of(full, bare)) {
            for (var profile : List.of(direct, anonymous)) {
                var guide = renderer.render(new RenderRequest(2, SourceKind.APPLICATION, "java_spring_boot_zero_code",
                        null, null, null, Environment.KUBERNETES, Platform.LINUX_AMD64, profile.id(), service,
                        new Setup(null, null, null, launch, null))).blocks();
                String command = block(guide, "send_kubernetes").content();
                String secret = command.split("create secret generic ")[1].split(" ")[0];
                assertTrue(secrets.add(secret));
                assertEquals("hertzbeat-otel.orders.web." + kubernetesFingerprint(guide), secret);
                var keys = block(guide, "configure_exporter").content().lines().map(line -> line.split("=", 2)[0]).sorted().toList();
                assertTrue(command.contains("for key in " + String.join(" ", keys) + "; do"));
                assertTrue(command.contains("grep -q \"^$key=.\""));
                assertEquals(keys.size(), command.lines().filter(line -> line.contains("secretKeyRef:")).count());
                for (String key : keys) {
                    assertTrue(command.contains("secretKeyRef: {name: " + secret + ", key: " + key + "}"));
                }
                assertEquals(service == full, command.contains("key: OTEL_RESOURCE_ATTRIBUTES"));
                assertEquals(profile == direct, command.contains("key: OTEL_EXPORTER_OTLP_HEADERS"));
                assertFalse(command.contains("set env "));
                assertFalse(command.contains("--force-conflicts"));
            }
        }
    }

    @Test
    void keepsSecretsOutOfTheImageAndRefreshesAnExistingKubernetesSecret() {
        String id = "java_spring_boot_zero_code";
        var cluster = new Launch("kubernetes", "orders", "test-only", "web");
        var guide = plan(id, Environment.KUBERNETES, cluster);
        assertTrue(guide.stream().noneMatch(b -> b.id().equals("configure_image")));
        String deployment = block(guide, "send_kubernetes").content();
        assertTrue(deployment.contains("kubectl -n test-only apply --server-side --field-manager=hertzbeat-otel-web "));
        assertTrue(deployment.contains("kind: Deployment\nmetadata:\n  name: 'orders'"));
        assertTrue(deployment.contains("containers:\n      - name: 'web'\n        env:"));
        assertTrue(deployment.contains("apply_hertzbeat_env --dry-run=server\n  kubectl -n test-only create secret generic "));
        assertFalse(deployment.contains("envFrom:"));
        assertTrue(deployment.contains("if [ \"$generation\" = \"$updated\" ]"));
        assertTrue(deployment.contains("rollout restart deployment/orders"));
        assertTrue(deployment.contains("rollout status deployment/orders --timeout=180s"));
        assertFalse(deployment.contains(TOKEN_PLACEHOLDER));
        var compose = plan(id, Environment.DOCKER, new Launch("compose", "web", null, null));
        assertTrue(block(compose, "configure_compose").content().contains("format: raw"));
        assertEquals("docker compose config --quiet && docker compose build web", block(compose, "configure_build").content());
        assertEquals("docker compose up -d --no-build --pull never --no-deps --force-recreate web", block(compose, "send_compose").content());
        assertTrue(compose.indexOf(block(compose, "configure_compose")) < compose.indexOf(block(compose, "configure_build")));
        assertTrue(compose.indexOf(block(compose, "configure_build")) < compose.indexOf(block(compose, "send_compose")));
        assertFalse(block(compose, "configure_image").content().contains("OTEL_EXPORTER_OTLP_HEADERS"));
        for (var invalid : List.of(new Launch("kubernetes", "orders", null, "web"),
                new Launch("kubernetes", "orders", "default", "web:debug"),
                new Launch("kubernetes", "-all", "default", "web"))) {
            assertThrows(InstrumentationV2RequestException.class, () -> plan(id, Environment.KUBERNETES, invalid));
        }
    }

    @Test
    void genericComposeUsesTheExistingInstrumentedImageWithoutRebuilding() {
        var compose = plan("generic_generic_sdk_preview", Environment.DOCKER, new Launch("compose", "orders", null, null));
        assertTrue(compose.stream().noneMatch(b -> List.of("configure_image", "configure_build").contains(b.id())));
        assertEquals("docker compose config --quiet && docker compose pull --policy missing orders", block(compose, "configure_pull").content());
        assertEquals("docker compose up -d --no-build --pull missing --no-deps --force-recreate orders", block(compose, "send_compose").content());
        var docker = plan("generic_generic_sdk_preview", Environment.DOCKER, new Launch("docker", "shop/orders:1.2", null, null));
        assertEquals("docker image inspect shop/orders:1.2 >/dev/null 2>&1 || docker pull shop/orders:1.2", block(docker, "configure_pull").content());
    }

    @Test
    void copiesOnlyTheVariablesNeededByPhpWebWorkers() {
        var guide = plan("php_php_generic_zero_code", Environment.VM, new Launch("fpm", "php8.4-fpm.service", null, null));
        String env = block(guide, "configure_exporter").content();
        String pool = block(guide, "configure_pool").content();
        assertTrue(env.contains("OTEL_PHP_AUTOLOAD_ENABLED=true"));
        assertFalse(pool.contains("clear_env"));
        assertFalse(pool.contains(TOKEN_PLACEHOLDER));
        assertTrue(pool.contains("env[OTEL_EXPORTER_OTLP_HEADERS] = $OTEL_EXPORTER_OTLP_HEADERS"));
        assertTrue(pool.contains("env[OTEL_PHP_AUTOLOAD_ENABLED] = $OTEL_PHP_AUTOLOAD_ENABLED"));
    }

    private List<GuideBlock> plan(String id, Environment env, Launch launch) {
        return plan(id, env, launch, OtlpTransport.HTTP_PROTOBUF);
    }

    private List<GuideBlock> plan(String id, Environment env, Launch launch, OtlpTransport transport) {
        var recipe = catalog.requireRecipe(SourceKind.APPLICATION, id);
        return renderer(transport).render(new RenderRequest(2, SourceKind.APPLICATION, id,
                recipe.language(), recipe.framework(), recipe.method(), env, recipe.platforms().getFirst(), PROFILE_ID,
                new ServiceIdentity("checkout-api", "commerce", "prod"),
                new Setup(null, null, null, launch, recipe.framework() == Framework.DJANGO ? "shop.settings.stage" : null))).blocks();
    }

    @Test
    void buildsVerifiedPhpExtensionsWithoutRequiringPeclInTheOfficialImage() {
        for (String id : List.of("php_php_generic_zero_code", "php_laravel_zero_code")) {
            for (var launch : List.of(new Launch("docker", "checkout:1.0", null, null),
                    new Launch("compose", "checkout", null, null))) {
                for (var transport : List.of(OtlpTransport.HTTP_PROTOBUF, OtlpTransport.GRPC)) {
                    var steps = plan(id, Environment.DOCKER, launch, transport);
                    var download = block(steps, "install_install_and_verify_command").content();
                    var image = block(steps, "configure_image").content();
                    boolean grpc = transport == OtlpTransport.GRPC;
                    assertTrue(download.contains("https://pecl.php.net/get/opentelemetry-1.5.0.tgz"));
                    assertTrue(download.contains("796676e071b2c6502c4dbdacccd1a2b29e12bf81d5d514b7ba85ce37de232073"
                            + "  opentelemetry-1.5.0.tgz' | sha256sum -c -"));
                    assertEquals(grpc, download.contains("https://pecl.php.net/get/grpc-1.86.1.tgz"));
                    assertEquals(grpc, download.contains("53f6c04acb54089b625086158cf388fd38320623c0aa131768e8668f6d2d063f"
                            + "  grpc-1.86.1.tgz' | sha256sum -c -"));
                    assertEquals(grpc, image.startsWith("RUN php -r 'if (PHP_VERSION_ID >= 80600)"));
                    assertEquals(grpc, image.contains("grpc 1.86.1 requires PHP < 8.6. Select OTLP HTTP/protobuf."));
                    assertTrue(image.contains("COPY opentelemetry-1.5.0.tgz /tmp/\n"));
                    assertTrue(image.contains("docker-php-ext-install -j2 opentelemetry"));
                    assertTrue(image.contains("php --ri opentelemetry"));
                    assertEquals(grpc, image.contains("apt-get install -y --no-install-recommends zlib1g-dev"));
                    assertEquals(grpc, image.contains("COPY grpc-1.86.1.tgz /tmp/"));
                    assertEquals(grpc, image.contains("docker-php-ext-install -j2 grpc"));
                    assertEquals(grpc, image.contains("php --ri grpc"));
                    assertFalse(image.contains("pecl install"));
                    assertFalse(image.contains("Authorization"));
                    assertTrue(steps.stream().noneMatch(step -> step.id().equals("install_pecl")));
                }
            }
        }
    }

    @Test
    void suppliesDjangoSettingsBeforeAutoInstrumentationForEveryLauncher() {
        String id = "python_django_zero_code";
        for (var launch : List.of(new Launch("script", "start.sh", null, null),
                new Launch("gunicorn", "shop.wsgi:application", null, null))) {
            var blocks = plan(id, Environment.VM, launch);
            assertTrue(block(blocks, "configure_exporter").content().contains("export DJANGO_SETTINGS_MODULE='shop.settings.stage'"));
        }
        for (var launch : List.of(new Launch("docker", "shop:1", null, null), new Launch("compose", "web", null, null),
                new Launch("kubernetes", "shop", "test", "web"))) {
            var env = "kubernetes".equals(launch.mode()) ? Environment.KUBERNETES : Environment.DOCKER;
            var blocks = plan(id, env, launch);
            assertTrue(block(blocks, "configure_exporter").content().lines()
                    .anyMatch("DJANGO_SETTINGS_MODULE=shop.settings.stage"::equals));
        }
        var recipe = catalog.requireRecipe(SourceKind.APPLICATION, id);
        var direct = renderer(OtlpTransport.GRPC).render(request(recipe, Environment.VM, Platform.LINUX_ARM64));
        assertTrue(block(direct.blocks(), "configure_exporter").content().contains("export DJANGO_SETTINGS_MODULE='shop.settings'"));
        assertEquals("opentelemetry-instrument --logs_exporter otlp python manage.py runserver --noreload",
                block(direct.blocks(), "start_start_command").content());
        var docker = renderer(OtlpTransport.HTTP_PROTOBUF).render(request(recipe, Environment.DOCKER, Platform.LINUX_ARM64, "src/manage.py"));
        assertTrue(block(docker.blocks(), "container_container_config").content().endsWith("WORKDIR src"));
    }

    @Test
    void validatesDjangoSettingsAndRejectsThemForOtherFrameworks() {
        var renderer = renderer(OtlpTransport.HTTP_PROTOBUF);
        for (String id : List.of("python_django_zero_code", "python_flask_zero_code")) {
            var recipe = catalog.requireRecipe(SourceKind.APPLICATION, id);
            for (String invalid : List.of("", "./settings", "shop..settings", "shop.settings.py", "x;exit", "x\ny", "a.2", "x".repeat(257))) {
                var request = djangoRequest(recipe, invalid);
                assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(request));
            }
            if (recipe.framework() == Framework.DJANGO) {
                assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(djangoRequest(recipe, null)));
                assertTrue(block(renderer.render(djangoRequest(recipe, "settings")).blocks(), "configure_exporter")
                        .content().contains("export DJANGO_SETTINGS_MODULE='settings'"));
            } else {
                assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(djangoRequest(recipe, "shop.settings")));
            }
        }
    }

    private RenderRequest djangoRequest(RecipeOption recipe, String settings) {
        return new RenderRequest(2, SourceKind.APPLICATION, recipe.id(), recipe.language(), recipe.framework(), recipe.method(),
                Environment.VM, Platform.LINUX_ARM64, PROFILE_ID, new ServiceIdentity("checkout-api", "commerce", "prod"),
                settings == null ? null : new Setup(null, null, null, null, settings));
    }

    private RenderRequest request(RecipeOption recipe, Environment environment, Platform platform) {
        return request(recipe, environment, platform, recipe.method() == Method.EBPF ? "/opt/shop/bin/checkout" : null);
    }

    private RenderRequest request(RecipeOption recipe, Environment environment, Platform platform, String entrypoint) {
        String settings = recipe.framework() == Framework.DJANGO ? "shop.settings" : null;
        return new RenderRequest(2, SourceKind.APPLICATION, recipe.id(),
                recipe.language(), recipe.framework(), recipe.method(), environment, platform, PROFILE_ID,
                new ServiceIdentity("checkout-api", "commerce", "prod"),
                entrypoint == null && settings == null ? null : new Setup(null, entrypoint, null, null, settings));
    }

    private InstrumentationGuideV2Renderer renderer(OtlpTransport... transports) {
        var profile = profile(List.of(transports));
        return new InstrumentationGuideV2Renderer(
                catalog, new InstrumentationIntakeProfileV2Service(() -> List.of(profile)),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
    }

    private IntakeProfile profile(List<OtlpTransport> transports) {
        var endpoints = transports.stream().collect(Collectors.toMap(transport -> transport, transport ->
                IntakeEndpoint.fromUrl("https://east.example.test:" + (transport == OtlpTransport.GRPC ? 4317 : 4318))));
        return new IntakeProfile(PROFILE_ID, IntakeKind.HERTZBEAT_COLLECTOR, Availability.AVAILABLE, Gateway.COLLECTOR,
                transports, endpoints, "Authorization", "east", null);
    }

    private static Stream<RenderScenario> renderScenarios() {
        return Stream.of(
                new RenderScenario(
                        "java zero-code",
                        Language.JAVA,
                        Framework.SPRING_BOOT,
                        Method.ZERO_CODE,
                        Environment.DOCKER,
                        Platform.LINUX_AMD64,
                        List.of(
                                "releases/download/v2.34.0/opentelemetry-javaagent.jar",
                                "da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d",
                                "sha256sum -c -",
                                "-javaagent:/opt/opentelemetry-javaagent.jar",
                                "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf"),
                        List.of()),
                new RenderScenario(
                        "dotnet zero-code",
                        Language.DOTNET,
                        Framework.ASPNET_CORE,
                        Method.ZERO_CODE,
                        Environment.VM,
                        Platform.LINUX_AMD64,
                        List.of(
                                "releases/download/v1.20.0/",
                                "getconf GNU_LIBC_VERSION",
                                "sha256sum -c -",
                                "python3 -m zipfile -e",
                                "95870d686a49da43bee01ec5981d5e608957b1a49bf479e40b257705fcbd301d",
                                "31086426122fb3dfb91a221d8e7037f6553c4b0f98d8fd977064dabf31704b23",
                                ". \"$HOME/.otel-dotnet-auto/instrument.sh\"",
                                "OTEL_EXPORTER_OTLP_PROTOCOL='http/protobuf'"),
                        List.of()),
                new RenderScenario(
                        "node zero-code",
                        Language.NODEJS,
                        Framework.EXPRESS,
                        Method.ZERO_CODE,
                        Environment.DOCKER,
                        Platform.LINUX_AMD64,
                        List.of(
                                "@opentelemetry/api@1.10.0",
                                "@opentelemetry/auto-instrumentations-node@0.84.1",
                                "@opentelemetry/auto-instrumentations-node/register",
                                "NODE_OPTIONS",
                                "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf"),
                        List.of("OTEL_LOGS_EXPORTER=otlp")),
                new RenderScenario(
                        "python zero-code",
                        Language.PYTHON,
                        Framework.DJANGO,
                        Method.ZERO_CODE,
                        Environment.DOCKER,
                        Platform.LINUX_AMD64,
                        List.of(
                                "opentelemetry-distro==0.64b0",
                                "opentelemetry-exporter-otlp==1.43.0",
                                "opentelemetry-instrumentation-logging==0.64b0",
                                "opentelemetry-bootstrap -a install",
                                "opentelemetry-instrument --logs_exporter otlp python manage.py runserver --noreload",
                                "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf"),
                        List.of()),
                new RenderScenario(
                        "php zero-code",
                        Language.PHP,
                        Framework.LARAVEL,
                        Method.ZERO_CODE,
                        Environment.DOCKER,
                        Platform.LINUX_AMD64,
                        List.of(
                                "https://pecl.php.net/get/opentelemetry-1.5.0.tgz",
                                "docker-php-ext-install -j2 opentelemetry",
                                "open-telemetry/sdk:1.19.0",
                                "open-telemetry/exporter-otlp:1.7.0",
                                "open-telemetry/opentelemetry-auto-laravel:1.12.0",
                                "OTEL_PHP_AUTOLOAD_ENABLED=true",
                                "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf"),
                        List.of("OTEL_METRICS_EXPORTER=otlp", "OTEL_LOGS_EXPORTER=otlp")),
                new RenderScenario(
                        "go sdk",
                        Language.GO,
                        Framework.GO_GENERIC,
                        Method.SDK,
                        Environment.DOCKER,
                        Platform.LINUX_AMD64,
                        List.of(
                                "go.opentelemetry.io/otel@v1.48.0",
                                "go.opentelemetry.io/otel/sdk/log@v1.48.0",
                                "otel.SetLoggerProvider(loggerProvider)",
                                "go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0",
                                "autoexport.NewSpanExporter(ctx)",
                                "autoexport.NewMetricReader(ctx)",
                                "autoexport.NewLogExporter(ctx)",
                                "func setupOpenTelemetry(ctx context.Context)",
                                "shutdown, err := setupOpenTelemetry(context.Background())",
                                "RUN go build -o /application ./cmd/application",
                                "/application"),
                        List.of("go run ./cmd/application")),
                new RenderScenario(
                        "go ebpf preview",
                        Language.GO,
                        Framework.GO_GENERIC,
                        Method.EBPF,
                        Environment.VM,
                        Platform.LINUX_AMD64,
                        List.of(
                                "# Preview/WIP",
                                "--branch v0.25.0",
                                "make build",
                                "sudo --preserve-env=OTEL_SERVICE_NAME",
                                "OTEL_GO_AUTO_TARGET_EXE=/opt/shop/bin/checkout",
                                "id -u",
                                "instrumentation.v2.guide.go_ebpf_preview.disable_preview_disable_command",
                                "./otel-go-instrumentation"),
                        List.of("OTEL_METRICS_EXPORTER=otlp", "OTEL_LOGS_EXPORTER=otlp")),
                new RenderScenario(
                        "generic official sdk template",
                        Language.GENERIC,
                        Framework.GENERIC,
                        Method.SDK,
                        Environment.VM,
                        Platform.LINUX_ARM64,
                        List.of(
                                "https://opentelemetry.io/docs/languages/",
                                "instrumentation.v2.guide.generic_generic_sdk_preview.install_official_sdk_install_template",
                                "instrumentation.v2.guide.generic_generic_sdk_preview.start_official_sdk_start_template",
                                "instrumentation.v2.guide.generic_generic_sdk_preview.disable_official_sdk_disable_template"),
                        List.of(
                                "Select the concrete language adapter",
                                "HertzBeat SDK",
                                "HertzBeat Agent")));
    }

    private record RenderScenario(
            String name,
            Language language,
            Framework framework,
            Method method,
            Environment environment,
            Platform platform,
            List<String> expectedContent,
            List<String> forbiddenContent) {
        @Override
        public String toString() {
            return name;
        }
    }
}
