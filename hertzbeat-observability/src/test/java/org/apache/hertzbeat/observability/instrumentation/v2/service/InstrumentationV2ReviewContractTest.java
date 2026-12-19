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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Capability;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Framework;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.guide.InstrumentationGuideAdapterRegistry;
import org.apache.hertzbeat.observability.instrumentation.service.InstrumentationCatalogService;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationCollectorReadinessStore;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionSnapshot;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.SignalObservation;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.CatalogResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.PollingDecision;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Availability;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.DiscoveryStatus;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.ErrorCode;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Gateway;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeEndpoint;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.TransportSecurity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class InstrumentationV2ReviewContractTest {

    private static final long STARTED_AT = 1_710_000_000_000L;
    private static final long DETECTED_AT = STARTED_AT + 5_000L;

    @Test
    void rejectsUnlistedCollectorRecipeForRenderingAndDetection() {
        var profiles = List.of(serverProfile());
        var renderer = renderer(profiles);
        var detector = detectionService(profiles, ignored -> {
            throw new AssertionError("An unknown recipe must never query storage");
        }, ignored -> {
            throw new AssertionError("An unknown recipe must never check Collector readiness");
        });
        String unknown = "existing_otlp";
        assertTrue(catalog().catalog().recipes().stream().noneMatch(recipe -> recipe.id().equals(unknown)));
        var render = new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, unknown, null, null, null,
                Environment.VM, Platform.LINUX_ARM64, serverProfile().id(), service(), null);
        var detect = new DetectionRequest(2, SourceKind.EXISTING_OPENTELEMETRY, unknown, null, null, null,
                Environment.VM, Platform.LINUX_ARM64, service(), serverProfile().id(), STARTED_AT);
        assertEquals(InstrumentationV2RequestException.ErrorCode.SELECTION_INVALID,
                assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(render)).errorCode());
        assertEquals(InstrumentationV2RequestException.ErrorCode.SELECTION_INVALID,
                assertThrows(InstrumentationV2RequestException.class, () -> detector.detect(detect)).errorCode());
    }

    @Test
    void requiresTheCatalogRecipeEvenWhenApplicationFieldsAreComplete() {
        var profiles = List.of(serverProfile());
        var renderer = renderer(profiles);
        var detector = detectionService(profiles, ignored -> waitingSnapshot(), ignored -> {
            throw new AssertionError("Invalid recipes must not check Collector readiness");
        });
        var render = new RenderRequest(2, SourceKind.APPLICATION, null, Language.JAVA,
                Framework.JAVA_JAR, Method.ZERO_CODE, Environment.VM, Platform.LINUX_AMD64,
                serverProfile().id(), service(), null);
        var detect = new DetectionRequest(2, SourceKind.APPLICATION, null, Language.JAVA,
                Framework.JAVA_JAR, Method.ZERO_CODE, Environment.VM, Platform.LINUX_AMD64,
                service(), serverProfile().id(), STARTED_AT);
        assertEquals(InstrumentationV2RequestException.ErrorCode.SELECTION_INVALID,
                assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(render)).errorCode());
        assertEquals(InstrumentationV2RequestException.ErrorCode.SELECTION_INVALID,
                assertThrows(InstrumentationV2RequestException.class, () -> detector.detect(detect)).errorCode());
    }

    @Test
    void rendersEveryOfficialApplicationGuideWithoutBundling() {
        InstrumentationGuideV2Renderer renderer = renderer(List.of(serverProfile()));
        List<ApplicationCase> cases = List.of(
                new ApplicationCase(
                        Language.JAVA, Framework.SPRING_BOOT, Method.ZERO_CODE,
                        Environment.VM, Platform.LINUX_AMD64, "opentelemetry-javaagent.jar"),
                new ApplicationCase(
                        Language.DOTNET, Framework.ASPNET_CORE, Method.ZERO_CODE,
                        Environment.VM, Platform.LINUX_ARM64, "opentelemetry-dotnet-instrumentation-linux-glibc-"),
                new ApplicationCase(
                        Language.NODEJS, Framework.NODEJS, Method.ZERO_CODE,
                        Environment.DOCKER, Platform.LINUX_AMD64, "auto-instrumentations-node"),
                new ApplicationCase(
                        Language.PYTHON, Framework.DJANGO, Method.ZERO_CODE,
                        Environment.VM, Platform.LINUX_AMD64, "opentelemetry-bootstrap"),
                new ApplicationCase(
                        Language.PHP, Framework.PHP_GENERIC, Method.ZERO_CODE,
                        Environment.VM, Platform.LINUX_AMD64, "pecl install"),
                new ApplicationCase(
                        Language.GO, Framework.GO_GENERIC, Method.SDK,
                        Environment.VM, Platform.LINUX_AMD64, "autoexport.NewSpanExporter"),
                new ApplicationCase(
                        Language.GO, Framework.GO_GENERIC, Method.EBPF,
                        Environment.KUBERNETES, Platform.LINUX_AMD64, "OTEL_GO_AUTO_TARGET_EXE"),
                new ApplicationCase(
                        Language.GENERIC, Framework.GENERIC, Method.SDK,
                        Environment.VM, Platform.LINUX_ARM64, "https://opentelemetry.io/docs/languages/"));

        for (ApplicationCase item : cases) {
            var response = renderer.render(applicationRequest(item));
            assertTrue(response.blocks().stream().anyMatch(block ->
                    item.expected().equals(block.href())
                            || block.content() != null && block.content().contains(item.expected())));
            assertTrue(response.components().stream().allMatch(component -> !component.bundledWithHertzBeat()));
            assertTrue(response.blocks().stream()
                    .filter(block -> block.type() == BlockType.COMMAND)
                    .allMatch(block -> block.content() != null
                            && !block.content().startsWith("instrumentation.")));
        }
    }

    @Test
    void limitsNewApplicationLogSupportToVerifiedLinuxArm64Hosts() {
        var renderer = renderer(List.of(serverProfile()));
        for (var app : List.of(
                new ApplicationCase(Language.DOTNET, Framework.ASPNET_CORE, Method.ZERO_CODE,
                        Environment.VM, Platform.LINUX_ARM64, ""),
                new ApplicationCase(Language.PYTHON, Framework.FLASK, Method.ZERO_CODE,
                        Environment.VM, Platform.LINUX_ARM64, ""),
                new ApplicationCase(Language.PYTHON, Framework.DJANGO, Method.ZERO_CODE,
                        Environment.VM, Platform.LINUX_ARM64, ""),
                new ApplicationCase(Language.GO, Framework.GO_GENERIC, Method.SDK,
                        Environment.VM, Platform.LINUX_ARM64, ""))) {
            for (Environment environment : Environment.values()) {
                for (Platform platform : Platform.values()) {
                    var guide = renderer.render(applicationRequest(new ApplicationCase(
                            app.language(), app.framework(), app.method(), environment, platform, "")));
                    var exporter = guide.blocks().stream().filter(block -> "configure_exporter".equals(block.id()))
                            .findFirst().orElseThrow();
                    boolean host = environment == Environment.VM;
                    assertEquals(host ? "bash" : "dotenv", exporter.language());
                    String prefix = host ? LaunchGuide.clearSignalOverrides("unset ") + "export " : "";
                    assertTrue(exporter.content().startsWith(prefix + "OTEL_EXPORTER_OTLP_ENDPOINT="), app::toString);
                    assertEquals(host, exporter.content().contains("unset OTEL_EXPORTER_OTLP_LOGS_ENDPOINT"));
                    boolean certified = app.language() != Language.PYTHON
                            && environment == Environment.VM && platform == Platform.LINUX_ARM64;
                    assertEquals(certified ? Capability.SUPPORTED : Capability.PREVIEW, guide.signals().logs(), app::toString);
                }
            }
        }
    }

    @Test
    void rejectsRemovedPowerShellSourceBeforeRenderingOrDetecting() {
        var profiles = List.of(serverProfile());
        var request = new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, "powershell", null, null, null,
                Environment.VM, Platform.LINUX_ARM64, "server-primary", service(), null);
        var detection = new DetectionRequest(2, request.sourceKind(), request.recipeId(), null, null, null,
                request.environment(), request.platform(), request.service(), request.intakeProfileId(), STARTED_AT);
        var detector = detectionService(profiles, ignored -> {
            throw new AssertionError("No signal query expected");
        }, ignored -> {
            throw new AssertionError("No Collector query expected");
        });
        var renderError = assertThrows(InstrumentationV2RequestException.class, () -> renderer(profiles).render(request));
        var detectError = assertThrows(InstrumentationV2RequestException.class, () -> detector.detect(detection));
        assertEquals(InstrumentationV2RequestException.ErrorCode.SELECTION_INVALID, renderError.errorCode());
        assertEquals(renderError.errorCode(), detectError.errorCode());
    }

    @Test
    void phpRequiresAnActiveHookManagerAndOnlyInstallsGrpcForGrpcProfiles() {
        var renderer = renderer(List.of(serverProfile(), grpcProfile()));
        for (String recipe : List.of("php_php_generic_zero_code", "php_laravel_zero_code")) {
            for (var platform : List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64)) {
                for (boolean grpc : List.of(false, true)) {
                    var guide = renderer.render(sdkRequest(recipe, Environment.VM, platform,
                            grpc ? grpcProfile() : serverProfile()));
                    var install = guide.blocks().stream().filter(b -> "install_install_command".equals(b.id()))
                            .findFirst().orElseThrow().content();
                    var extensions = guide.blocks().stream().filter(b -> "install_php_extension".equals(b.id()))
                            .findFirst().orElseThrow().content();
                    assertTrue(install.contains("composer config --no-plugins allow-plugins.tbachert/spi true\n"
                            + "composer require "));
                    List<String> steps = guide.blocks().stream().map(b -> b.id()).toList();
                    assertTrue(steps.contains("install_pecl"));
                    assertTrue(steps.indexOf("install_pecl") < steps.indexOf("install_php_ini"));
                    assertTrue(steps.indexOf("install_php_ini") < steps.indexOf("install_php_extension"));
                    assertTrue(steps.indexOf("install_php_extension") < steps.indexOf("install_php_check"));
                    assertTrue(steps.indexOf("install_php_check") < steps.indexOf("install_install_command"));
                    var pecl = guide.blocks().get(steps.indexOf("install_pecl")).content();
                    var verify = guide.blocks().get(steps.indexOf("install_php_check")).content();
                    assertEquals(grpc, pecl.contains("pecl install grpc-1.86.1"));
                    assertEquals(grpc, pecl.startsWith("php -r 'if (PHP_VERSION_ID >= 80600)"));
                    assertEquals(grpc, pecl.contains("exit(1); }' &&\npecl install opentelemetry-1.5.0 &&\npecl install grpc-1.86.1"));
                    assertEquals(grpc, verify.contains("php --ri grpc"));
                    assertTrue(verify.startsWith("php --ri opentelemetry"));
                    assertEquals(grpc, install.contains("open-telemetry/transport-grpc:1.4.0 grpc/grpc:1.86.1"));
                    assertEquals(grpc, extensions.contains("extension=grpc.so"));
                    assertTrue(extensions.contains("extension=opentelemetry.so"));
                }
            }
        }
    }

    @Test
    void linuxSdkGuidesPinDependenciesAndIsolateTransportAndRuntimeRestrictions() {
        var renderer = renderer(List.of(serverProfile(), grpcProfile()));
        for (var entry : Map.of(
                "rust_sdk", "0.33.1", "swift_sdk", "2.6.0", "ruby_sdk", "1.14.0",
                "cpp_sdk", "1.30.0", "elixir_sdk", "1.7.0").entrySet()) {
            var id = entry.getKey();
            var guide = renderer.render(sdkRequest(id, Environment.VM, Platform.LINUX_ARM64, serverProfile()));
            assertEquals(entry.getValue(), guide.components().getFirst().version(), id);
            assertFalse(guide.components().getFirst().bundledWithHertzBeat());
            var headers = guide.blocks().stream().filter(b -> "configure_exporter".equals(b.id())).findFirst().orElseThrow();
            var sample = guide.blocks().stream().filter(b -> "sdk_example".equals(b.id())).findFirst().orElseThrow();
            var setup = guide.blocks().stream().filter(b -> "sdk_setup".equals(b.id())).findFirst().orElseThrow();
            assertTrue(setup.content().contains(entry.getValue()), id);
            assertEquals(List.of("authorizationToken"), headers.placeholders());
            assertTrue(headers.content().contains("OTEL_EXPORTER_OTLP_PROTOCOL='http/protobuf'"));
            String header = "elixir_sdk".equals(id) ? "Bearer " : "Bearer%20";
            assertTrue(headers.content().contains("Authorization=" + header + "${HERTZBEAT_TOKEN}"), id);
            if (!"ruby_sdk".equals(id)) {
                var ids = guide.blocks().stream().map(b -> b.id()).toList();
                assertTrue(ids.contains("sdk_build"), id);
                assertTrue(ids.indexOf("sdk_example") < ids.indexOf("sdk_build"), id);
                assertTrue(ids.indexOf("sdk_build") < ids.indexOf("configure_exporter"), id);
                assertFalse(guide.blocks().get(ids.indexOf("sdk_run")).content().contains("&&"), id);
            }
            assertTrue(sample.content().contains("trace-id "), id);
            assertTrue(sample.content().contains("OTEL_SERVICE_NAME"), id);
            assertFalse(sample.content().contains("HERTZBEAT_TOKEN"), id);
            assertTrue(guide.blocks().stream().anyMatch(b -> "sdk_run".equals(b.id()) && b.type() == BlockType.COMMAND));
            assertTrue(guide.blocks().stream().anyMatch(b -> b.type() == BlockType.CHECK));
            assertTrue(guide.blocks().stream().anyMatch(b -> b.type() == BlockType.NOTE));
            assertEquals(Capability.SUPPORTED, guide.signals().traces());
            var otherSignals = "elixir_sdk".equals(id) ? Capability.UNSUPPORTED : Capability.SUPPORTED;
            assertEquals(otherSignals, guide.signals().logs());
            assertEquals(otherSignals, guide.signals().metrics());
            assertEquals(otherSignals == Capability.SUPPORTED, sample.content().contains("checkout_source_size"));
            var preview = renderer.render(sdkRequest(id, Environment.VM, Platform.LINUX_AMD64, serverProfile()));
            assertEquals(Capability.PREVIEW, preview.signals().traces());
            var otherPreview = "elixir_sdk".equals(id) ? Capability.UNSUPPORTED : Capability.PREVIEW;
            assertEquals(otherPreview, preview.signals().metrics());
            assertEquals(otherPreview, preview.signals().logs());
            for (var invalid : List.of(
                    sdkRequest(id, Environment.DOCKER, Platform.LINUX_ARM64, serverProfile()),
                    sdkRequest(id, Environment.KUBERNETES, Platform.LINUX_ARM64, serverProfile()))) {
                assertEquals(InstrumentationV2RequestException.ErrorCode.SELECTION_INVALID,
                        assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(invalid)).errorCode());
            }
            var grpcOnly = sdkRequest(id, Environment.VM, Platform.LINUX_ARM64, grpcProfile());
            assertEquals(InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_UNAVAILABLE,
                    assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(grpcOnly)).errorCode());
        }
    }

    @Test
    void swiftForwardsOnlyTheSelectedIntakeHeadersToAllThreeExporters() {
        var server = serverProfile();
        var external = new IntakeProfile(
                "external-none", IntakeKind.EXTERNAL_OTEL_COLLECTOR, Availability.AVAILABLE, Gateway.EXTERNAL,
                server.supportedTransports(), server.endpoints(), Authentication.NONE, null, null, null);
        var renderer = renderer(List.of(server, external));
        for (var profile : List.of(external, server)) {
            var guide = renderer.render(sdkRequest("swift_sdk", Environment.VM, Platform.LINUX_ARM64, profile));
            var sample = guide.blocks().stream().filter(b -> "sdk_example".equals(b.id())).findFirst().orElseThrow();
            boolean bearer = profile.authentication() == Authentication.BEARER_TOKEN;
            assertEquals(bearer, sample.content().contains("OTEL_EXPORTER_OTLP_HEADERS"));
            assertEquals(!bearer, sample.content().contains("let headers = [(String, String)]()"));
            for (String signal : List.of("metrics", "logs", "traces")) {
                assertTrue(sample.content().contains("appendingPathComponent(\"v1/" + signal + "\"), envVarHeaders: headers)"));
            }
        }
    }

    private RenderRequest sdkRequest(String id, Environment environment, Platform platform, IntakeProfile profile) {
        return new RenderRequest(2, SourceKind.APPLICATION, id, null, null, null,
                environment, platform, profile.id(), service(), null);
    }

    @Test
    void usesSchemeDefaultPortsForGrpcCommandsAndApplicationExporters() {
        for (var example : Map.of("http://receiver.test", "receiver.test:80", "https://[::1]/", "[::1]:443",
                "http://[::1]:4317", "[::1]:4317").entrySet()) {
            var profile = intakeEndpoints(Map.of(OtlpTransport.GRPC, IntakeEndpoint.fromUrl(example.getKey())));
            var commands = sendCommands(quickStart(profile));
            assertEquals(3, commands.size());
            assertTrue(commands.stream().allMatch(cmd -> cmd.contains("--otlp-endpoint '" + example.getValue() + "'")));
            var application = renderer(List.of(profile)).render(applicationRequest(new ApplicationCase(
                    Language.GO, Framework.GO_GENERIC, Method.SDK, Environment.VM, Platform.LINUX_ARM64, "")));
            String scheme = example.getKey().startsWith("https:") ? "https://" : "http://";
            assertTrue(application.blocks().stream().filter(block -> "configure_exporter".equals(block.id()))
                    .anyMatch(block -> block.content().contains(scheme + example.getValue())));
        }
    }

    @Test
    void rejectsProfilesWithInvalidTransportPaths() {
        var grpc = IntakeEndpoint.fromUrl("http://receiver.test:4317/api/otlp");
        var http = IntakeEndpoint.fromUrl("https://receiver.test/proxy/api/otlp");
        for (var profile : List.of(intakeEndpoints(Map.of(OtlpTransport.GRPC, grpc)),
                intakeEndpoints(Map.of(OtlpTransport.HTTP_PROTOBUF,
                        IntakeEndpoint.fromUrl("https://receiver.test/v1/traces/"))))) {
            var listing = new InstrumentationIntakeProfileV2Service(() -> List.of(profile)).profiles();
            assertNull(listing.defaultProfileId());
            assertEquals(Availability.UNAVAILABLE, listing.profiles().getFirst().availability());
            assertEquals(InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_UNAVAILABLE,
                    assertThrows(InstrumentationV2RequestException.class, () -> quickStart(profile)).errorCode());
        }

        var mixed = intakeEndpoints(Map.of(OtlpTransport.GRPC, grpc, OtlpTransport.HTTP_PROTOBUF, http));
        var response = quickStart(mixed);
        assertEquals(Map.of(OtlpTransport.HTTP_PROTOBUF, http), response.intakeProfile().endpoints());
        assertTrue(sendCommands(response).stream().allMatch(cmd -> cmd.contains("/proxy/api/otlp/v1/")));
    }

    private IntakeProfile intakeEndpoints(Map<OtlpTransport, IntakeEndpoint> endpoints) {
        return new IntakeProfile("server-primary", IntakeKind.SERVER, Availability.AVAILABLE, Gateway.SERVER,
                List.copyOf(endpoints.keySet()), endpoints, "Authorization", null, null);
    }

    @Test
    void rendersTelemetrygenCommandsThatActuallyTargetTheSelectedProfile() {
        var response = renderer(List.of(serverProfile())).render(new RenderRequest(
                2, SourceKind.QUICK_START, "opentelemetry_telemetrygen",
                null, null, null, Environment.VM, Platform.LINUX_AMD64,
                "server-primary", service(), null));

        assertEquals("0.167.0", response.components().getFirst().version());
        assertTrue(response.components().getFirst().sourceUrl().contains("/tree/v0.167.0/cmd/telemetrygen"));
        for (String signal : List.of("metrics", "logs", "traces")) {
            assertTrue(response.blocks().stream().anyMatch(block -> block.content() != null
                    && block.content().contains("telemetrygen " + signal)
                    && block.content().contains("--otlp-endpoint")
                    && block.content().contains("otel.example.test")
                    && block.content().contains("Authorization=")
                    && block.content().contains("${HERTZBEAT_TOKEN}")
                    && block.content().contains("service.namespace")
                    && block.content().contains("deployment.environment.name")));
        }
        assertTrue(response.blocks().stream().anyMatch(block ->
                block.type() == BlockType.NOTE && block.bodyKey().contains("no_persistence")));

        var grpcResponse = renderer(List.of(grpcProfile())).render(new RenderRequest(
                2, SourceKind.QUICK_START, "opentelemetry_telemetrygen",
                null, null, null, Environment.VM, Platform.LINUX_AMD64,
                "external:grpc", service(), null));
        assertTrue(grpcResponse.blocks().stream().filter(block -> block.id().startsWith("send_"))
                .allMatch(block -> block.content().contains("--otlp-endpoint 'grpc.example.test:4317'")
                        && !block.content().contains("--otlp-http")));
    }

    @Test
    void scopesEveryQuickStartSignalToTheSelectedInstanceAndRoute() {
        for (IntakeProfile profile : List.of(serverProfile(), collectorProfile(), grpcProfile())) {
            List<String> commands = sendCommands(quickStart(profile));
            assertEquals(3, commands.size());
            assertEquals(1, commands.stream().filter(command -> command.contains("--otlp-metric-name gen")).count());
            for (String command : commands) {
                assertTrue(command.contains("--otlp-attributes 'service.instance.id=\"checkout-7d9\"'"));
                assertTrue(command.contains("--telemetry-attributes 'http.route=\"/checkout/{id}\"'"));
                assertFalse(command.contains("--otlp-attributes 'http.route="));
                assertEquals(profile.collectorId() != null, command.contains("hertzbeat.collector.id"));
            }
        }
    }

    @Test
    void omitsUnselectedQuickStartAttributesAndQuotesOperatorValues() {
        var renderer = renderer(List.of(serverProfile()));
        for (String command : sendCommands(renderer.render(new RenderRequest(
                2, SourceKind.QUICK_START, "opentelemetry_telemetrygen",
                null, null, null, Environment.VM, Platform.LINUX_ARM64,
                "server-primary", new ServiceIdentity("orders", null, null), null)))) {
            assertFalse(command.contains("--otlp-attributes"));
            assertFalse(command.contains("--telemetry-attributes"));
        }
        for (String command : sendCommands(renderer.render(new RenderRequest(
                2, SourceKind.QUICK_START, "opentelemetry_telemetrygen",
                null, null, null, Environment.VM, Platform.LINUX_ARM64,
                "server-primary", new ServiceIdentity("orders", null, null, "shop's-1", "/shop's/:id"), null)))) {
            assertTrue(command.contains("'service.instance.id=\"shop'\"'\"'s-1\"'"));
            assertTrue(command.contains("'http.route=\"/shop'\"'\"'s/:id\"'"));
        }
    }

    @Test
    void rendersTelemetrygenTransportSecurityWithoutDowngradingTls() {
        var plaintextHttp = quickStart(plaintextHttpProfile());
        assertTrue(sendCommands(plaintextHttp).stream()
                .allMatch(command -> command.contains("--otlp-http")
                        && command.contains("--otlp-insecure")));

        var plaintextGrpc = quickStart(plaintextGrpcProfile());
        assertTrue(sendCommands(plaintextGrpc).stream()
                .allMatch(command -> !command.contains("--otlp-http")
                        && command.contains("--otlp-insecure")));

        var tlsHttp = quickStart(serverProfile());
        assertTrue(sendCommands(tlsHttp).stream()
                .allMatch(command -> command.contains("--otlp-http")
                        && !command.contains("--otlp-insecure")));

        var tlsGrpc = quickStart(grpcProfile());
        assertTrue(sendCommands(tlsGrpc).stream()
                .allMatch(command -> !command.contains("--otlp-http")
                        && !command.contains("--otlp-insecure")));
    }

    @Test
    void telemetrygenCommandDoesNotExposeMaterializedTokenInVisibleLogs(@TempDir Path tempDir) throws Exception {
        Path executable = tempDir.resolve(".hertzbeat-telemetrygen/telemetrygen");
        Files.createDirectories(executable.getParent());
        Files.writeString(
                executable,
                "#!/bin/sh\nprintf '%s\\n' \"$*\"\nprintf '%s\\n' \"$*\" >&2\n"
                        + "[ \"${FAIL_TELEMETRYGEN:-0}\" -eq 0 ]\n",
                StandardCharsets.UTF_8);
        assertTrue(executable.toFile().setExecutable(true));

        String syntheticToken = "hb_test_token_7f3c9d2e";
        String command = sendCommands(quickStart(plaintextGrpcProfile())).getFirst()
                .replace("${HERTZBEAT_TOKEN}", syntheticToken);
        Path stdoutLog = tempDir.resolve("stdout.log");
        Path stderrLog = tempDir.resolve("stderr.log");
        Process process = new ProcessBuilder("bash", "-c", command)
                .directory(tempDir.toFile())
                .redirectOutput(stdoutLog.toFile())
                .redirectError(stderrLog.toFile())
                .start();

        assertEquals(0, process.waitFor());
        assertEquals("telemetrygen: success\n", Files.readString(stdoutLog));
        assertEquals("", Files.readString(stderrLog));

        Path failedStdoutLog = tempDir.resolve("failed-stdout.log");
        Path failedStderrLog = tempDir.resolve("failed-stderr.log");
        ProcessBuilder failedProcessBuilder = new ProcessBuilder("bash", "-c", command)
                .directory(tempDir.toFile())
                .redirectOutput(failedStdoutLog.toFile())
                .redirectError(failedStderrLog.toFile());
        failedProcessBuilder.environment().put("FAIL_TELEMETRYGEN", "1");
        Process failedProcess = failedProcessBuilder.start();

        assertEquals(1, failedProcess.waitFor());
        assertEquals("", Files.readString(failedStdoutLog));
        assertEquals("telemetrygen: failed\n", Files.readString(failedStderrLog));
        for (Path log : List.of(stdoutLog, stderrLog, failedStdoutLog, failedStderrLog)) {
            assertFalse(Files.readString(log).contains(syntheticToken));
        }
    }

    @Test
    void treatsTraceExporterErrorsAsFailuresEvenWithZeroExitStatus(@TempDir Path tempDir) throws Exception {
        Path executable = tempDir.resolve(".hertzbeat-telemetrygen/telemetrygen");
        Files.createDirectories(executable.getParent());
        Files.writeString(executable, """
                #!/bin/sh
                printf '2026/12/15 00:00:00 traces export: failed to send: 401 (%s)\\n' "$*" >&2
                exit 0
                """, StandardCharsets.UTF_8);
        assertTrue(executable.toFile().setExecutable(true));
        for (var profile : List.of(serverProfile(), grpcProfile())) {
            String command = sendCommands(quickStart(profile)).stream()
                    .filter(value -> value.contains("telemetrygen traces ")).findFirst().orElseThrow()
                    .replace("${HERTZBEAT_TOKEN}", "hb_sensitive_value");
            Process process = new ProcessBuilder("bash", "-c", command)
                    .directory(tempDir.toFile()).redirectErrorStream(true).start();
            assertEquals(1, process.waitFor());
            assertEquals("telemetrygen: failed\n", new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    @Test
    void standaloneCollectorStartsWithThreeLoopbackPipelinesAndDoesNotOverwriteExistingFiles() {
        var response = renderer(List.of(serverProfile())).render(new RenderRequest(
                2, SourceKind.EXISTING_OPENTELEMETRY, "opentelemetry_collector",
                null, null, null, null, null, "server-primary", service(), null));
        String config = response.blocks().stream()
                .filter(block -> "configure_source".equals(block.id()))
                .findFirst().orElseThrow().content();
        assertTrue(config.contains("endpoint: 127.0.0.1:4318"));
        assertTrue(config.contains("endpoint: 127.0.0.1:4317"));
        assertTrue(config.contains("pipelines:"));
        assertEquals(3, config.lines().filter(line -> line.contains("receivers: [otlp]")).count());
        assertEquals(3, config.lines().filter(line -> line.contains("exporters: [otlp_http/hertzbeat]")).count());
        assertTrue(response.blocks().stream().anyMatch(block ->
                "collector_setup".equals(block.id()) && block.type() == BlockType.NOTE));
        assertTrue(response.blocks().stream().anyMatch(block ->
                "./.hertzbeat-contrib/otelcol-contrib --config collector.yaml".equals(block.content())));
    }

    @Test
    void distinguishesEmptyDiscoveryFromLookupFailure() throws Exception {
        var empty = new InstrumentationIntakeProfileV2Service(List::of).profiles();
        var failed = new InstrumentationIntakeProfileV2Service(() -> {
            throw new IllegalStateException("private backend detail");
        }).profiles();

        assertEquals(DiscoveryStatus.UNCONFIGURED, empty.status());
        assertNull(empty.errorCode());
        assertEquals(DiscoveryStatus.UNAVAILABLE, failed.status());
        assertEquals(ErrorCode.DISCOVERY_UNAVAILABLE, failed.errorCode());
        ObjectMapper mapper = new ObjectMapper();
        assertEquals(
                "{\"schemaVersion\":2,\"status\":\"unconfigured\",\"profiles\":[]}",
                mapper.writeValueAsString(empty));
        assertEquals(
                "{\"schemaVersion\":2,\"status\":\"unavailable\","
                        + "\"errorCode\":\"intake_profile_discovery_unavailable\",\"profiles\":[]}",
                mapper.writeValueAsString(failed));
        assertFalse(mapper.writeValueAsString(failed).contains("private backend detail"));
    }

    @Test
    void returnsPollingJumpsQueryErrorsAndCollectorReadiness() {
        var queryFailure = detectionService(
                List.of(serverProfile()), ignored -> {
                    throw new IllegalStateException("private query detail");
                }, ignored -> {
                    throw new AssertionError("Server profile must not read Collector readiness");
                });
        var failed = queryFailure.detect(detectionRequest("server-primary"));
        assertEquals(DetectionStatus.ERROR, failed.signals().get(Signal.METRICS).status());
        assertEquals(DetectionErrorCode.STORAGE_QUERY_FAILED, failed.signals().get(Signal.METRICS).errorCode());
        assertEquals(PollingDecision.MANUAL_RETRY, failed.polling().decision());
        assertEquals(3, failed.queryJumps().size());
        assertTrue(failed.queryJumps().stream().noneMatch(jump -> jump.enabled()));
        assertEquals("server-primary", failed.queryJumpContext().intakeProfileId());
        assertEquals("/checkout/{id}", failed.queryJumpContext().endpoint());

        AtomicInteger readinessCalls = new AtomicInteger();
        var waiting = detectionService(
                List.of(collectorProfile()),
                ignored -> waitingSnapshot(),
                collectorId -> {
                    readinessCalls.incrementAndGet();
                    assertEquals("edge", collectorId);
                    return InstrumentationCollectorReadinessStore.CollectorReadiness.authenticationFailed();
                }).detect(detectionRequest("collector:edge"));
        assertEquals(1, readinessCalls.get());
        assertEquals(DetectionStatus.ERROR, waiting.signals().get(Signal.METRICS).status());
        assertEquals(
                DetectionErrorCode.AUTHENTICATION_FAILED,
                waiting.signals().get(Signal.METRICS).errorCode());
    }

    @Test
    void rejectsDuplicateRecipesIncompleteSignalsAndInconsistentBlocks() {
        CatalogResponse catalog = catalog().catalog();
        RecipeOption first = catalog.recipes().getFirst();
        RecipeOption duplicate = new RecipeOption(
                first.id(),
                first.kind(),
                first.labelKey() + ".duplicate",
                first.preview(),
                first.language(),
                first.framework(),
                first.method(),
                first.environments(),
                first.platforms(),
                first.previewPlatforms(),
                first.signals(),
                first.components(),
                first.blocksPreview());
        assertThrows(
                IllegalArgumentException.class,
                () -> new CatalogResponse(
                        2, catalog.groups(), catalog.sources(), List.of(first, duplicate)));

        DetectionResponse detected = detectionService(
                List.of(serverProfile()), ignored -> waitingSnapshot(), ignored -> null)
                .detect(detectionRequest("server-primary"));
        assertThrows(IllegalArgumentException.class, () -> new DetectionResponse(
                2,
                detected.detectedAt(),
                detected.context(),
                Map.of(Signal.METRICS, detected.signals().get(Signal.METRICS)),
                detected.polling(),
                detected.queryJumpContext(),
                detected.queryJumps()));

        RenderResponse rendered = renderer(List.of(serverProfile())).render(new RenderRequest(
                2, SourceKind.EXISTING_OPENTELEMETRY, "opentelemetry_collector",
                null, null, null, null, null, "server-primary", service(), null));
        GuideBlock exporter = rendered.blocks().getFirst();
        GuideBlock undeclaredMarker = new GuideBlock(
                exporter.id(),
                exporter.type(),
                exporter.titleKey(),
                exporter.bodyKey(),
                exporter.executionLocationKey(),
                exporter.language(),
                exporter.content(),
                exporter.href(),
                List.of());
        assertThrows(IllegalArgumentException.class, () -> new RenderResponse(
                rendered.schemaVersion(),
                rendered.sourceKind(),
                rendered.recipeId(),
                rendered.intakeProfile(),
                rendered.service(),
                rendered.signals(),
                rendered.components(),
                rendered.secretPlaceholders(),
                List.of(undeclaredMarker)));
        assertThrows(IllegalArgumentException.class, () -> new GuideBlock(
                "unsafe_link",
                BlockType.LINK,
                "instrumentation.v2.block.official_source",
                null,
                "instrumentation.location.external",
                null,
                null,
                "http://example.test/docs",
                List.of()));
    }

    private InstrumentationGuideV2Renderer renderer(List<IntakeProfile> profiles) {
        InstrumentationCatalogV2Service catalog = catalog();
        return new InstrumentationGuideV2Renderer(
                catalog,
                new InstrumentationIntakeProfileV2Service(() -> profiles),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
    }

    private RenderResponse quickStart(IntakeProfile profile) {
        return renderer(List.of(profile)).render(new RenderRequest(
                2, SourceKind.QUICK_START, "opentelemetry_telemetrygen",
                null, null, null, Environment.VM, Platform.LINUX_AMD64,
                profile.id(), service(), null));
    }

    private List<String> sendCommands(RenderResponse response) {
        return response.blocks().stream()
                .filter(block -> block.id().startsWith("send_"))
                .map(GuideBlock::content)
                .toList();
    }

    private InstrumentationDetectionV2Service detectionService(
            List<IntakeProfile> profiles,
            org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore store,
            InstrumentationCollectorReadinessStore readiness) {
        return new InstrumentationDetectionV2Service(
                catalog(),
                new InstrumentationIntakeProfileV2Service(() -> profiles),
                store,
                readiness,
                () -> DETECTED_AT);
    }

    private RenderRequest applicationRequest(ApplicationCase item) {
        var recipe = catalog().catalog().recipes().stream()
                .filter(r -> r.language() == item.language() && r.framework() == item.framework() && r.method() == item.method())
                .findFirst().orElseThrow();
        Setup setup = item.method() == Method.EBPF ? new Setup(null, "/opt/checkout", null, null, null) : null;
        if (item.framework() == Framework.DJANGO) {
            setup = new Setup(null, null, null, null, "orders.settings");
        }
        return new RenderRequest(
                2, SourceKind.APPLICATION, recipe.id(),
                item.language(), item.framework(), item.method(), item.environment(), item.platform(),
                "server-primary", service(), setup);
    }

    private DetectionRequest detectionRequest(String profileId) {
        return new DetectionRequest(
                2, SourceKind.QUICK_START, "opentelemetry_telemetrygen",
                null, null, null, Environment.VM, Platform.LINUX_AMD64,
                service(), profileId, STARTED_AT);
    }

    private DetectionSnapshot waitingSnapshot() {
        EnumMap<Signal, SignalObservation> observations = new EnumMap<>(Signal.class);
        for (Signal signal : Signal.values()) {
            observations.put(signal, SignalObservation.waiting());
        }
        return new DetectionSnapshot(observations);
    }

    private IntakeProfile serverProfile() {
        return new IntakeProfile(
                "server-primary", IntakeKind.SERVER, Availability.AVAILABLE, Gateway.SERVER,
                List.of(OtlpTransport.HTTP_PROTOBUF),
                Map.of(
                        OtlpTransport.HTTP_PROTOBUF,
                        new IntakeEndpoint(
                                "https://otel.example.test/api/otlp", TransportSecurity.TLS)),
                "Authorization", null, null);
    }

    private IntakeProfile collectorProfile() {
        return new IntakeProfile(
                "collector:edge", IntakeKind.HERTZBEAT_COLLECTOR, Availability.AVAILABLE, Gateway.COLLECTOR,
                List.of(OtlpTransport.HTTP_PROTOBUF),
                Map.of(
                        OtlpTransport.HTTP_PROTOBUF,
                        new IntakeEndpoint(
                                "https://edge.example.test/api/otlp", TransportSecurity.TLS)),
                "Authorization", "edge", null);
    }

    private IntakeProfile grpcProfile() {
        return new IntakeProfile(
                "external:grpc",
                IntakeKind.EXTERNAL_OTEL_COLLECTOR,
                Availability.AVAILABLE,
                Gateway.EXTERNAL,
                List.of(OtlpTransport.GRPC),
                Map.of(
                        OtlpTransport.GRPC,
                        new IntakeEndpoint("https://grpc.example.test:4317", TransportSecurity.TLS)),
                "Authorization",
                null,
                null);
    }

    private IntakeProfile plaintextHttpProfile() {
        return new IntakeProfile(
                "external:http-plaintext",
                IntakeKind.EXTERNAL_OTEL_COLLECTOR,
                Availability.AVAILABLE,
                Gateway.EXTERNAL,
                List.of(OtlpTransport.HTTP_PROTOBUF),
                Map.of(
                        OtlpTransport.HTTP_PROTOBUF,
                        new IntakeEndpoint("http://http.example.test:4318", TransportSecurity.PLAINTEXT)),
                "Authorization",
                null,
                null);
    }

    private IntakeProfile plaintextGrpcProfile() {
        return new IntakeProfile(
                "external:grpc-plaintext",
                IntakeKind.EXTERNAL_OTEL_COLLECTOR,
                Availability.AVAILABLE,
                Gateway.EXTERNAL,
                List.of(OtlpTransport.GRPC),
                Map.of(
                        OtlpTransport.GRPC,
                        new IntakeEndpoint("http://grpc.example.test:4317", TransportSecurity.PLAINTEXT)),
                "Authorization",
                null,
                null);
    }

    private ServiceIdentity service() {
        return new ServiceIdentity("checkout-api", "commerce", "prod", "checkout-7d9", "/checkout/{id}");
    }

    private InstrumentationCatalogV2Service catalog() {
        return new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
    }

    private record ApplicationCase(
            Language language,
            Framework framework,
            Method method,
            Environment environment,
            Platform platform,
            String expected) {
    }
}
