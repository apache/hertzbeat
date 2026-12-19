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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Signal;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.DetectionErrorCode;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionCriteria;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.DetectionSnapshot;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore.SignalObservation;
import org.apache.hertzbeat.observability.instrumentation.service.InstrumentationCatalogService;
import org.apache.hertzbeat.observability.instrumentation.guide.InstrumentationGuideAdapterRegistry;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationDetectionV2.DetectionStatus;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.HybridSetup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Launch;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderResponse;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Availability;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.ErrorCode;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Gateway;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeEndpoint;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.TransportSecurity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class InstrumentationV2ServicesTest {

    private static final long STARTED_AT = 1_710_000_000_000L;
    private static final long DETECTED_AT = STARTED_AT + 5_000L;

    @Test
    void rejectsBadHostLabelsAndKeepsAnExplicitLocalProbeOutOfTheCollectorConfiguration() {
        var renderer = new InstrumentationGuideV2Renderer(
                catalog(), new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile())),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        for (String host : List.of("bad..example", "1.2.3.999", "-a.local", "example-.test", "a".repeat(64))) {
            var setup = new HybridSetup("edge", host, 1158, null, null, null, null, null, null, null);
            assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(
                    hybridRequest("hertzbeat_hybrid_collector", setup)), host);
        }
        var collector = new HybridSetup("edge", "localhost", 1158, null, null, null, null, null, null, null);
        var probes = renderer.render(hybridRequest("hertzbeat_hybrid_collector", collector)).blocks().stream()
                .filter(b -> b.id().startsWith("probe_") || "install_telemetrygen".equals(b.id())).toList();
        assertEquals(3, probes.size());
        assertTrue(probes.stream().allMatch(b -> "instrumentation.location.local_sender".equals(b.executionLocationKey())));
        var demo = new HybridSetup("edge", "localhost", 1158, null, 10, "http://127.0.0.1:19512/metrics", 3, null, null, null);
        var own = renderer.render(hybridRequest("hertzbeat_prometheus", demo)).blocks();
        assertTrue(own.stream().noneMatch(b -> b.id().equals("start_demo_target")));
        var steps = renderer.render(hybridRequest("hertzbeat_prometheus", demo, new Launch("sample", null, null, null))).blocks();
        var server = steps.stream().filter(b -> b.id().equals("start_demo_target")).findFirst().orElseThrow();
        assertTrue(server.content().contains("hertzbeat_sample_queue_depth"));
        assertTrue(server.content().contains("127.0.0.1"));
        assertTrue(server.placeholders().isEmpty());
        var remote = new HybridSetup("edge", "localhost", 1158, null, 10, "http://shop:9000/metrics", 3, null, null, null);
        assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(
                hybridRequest("hertzbeat_prometheus", remote, new Launch("sample", null, null, null))));
        assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(
                hybridRequest("hertzbeat_hybrid_collector", collector, new Launch("sample", null, null, null))));
        String address = "http://127.0.0.1:8080/shop";
        var request = new HybridSetup("edge", "localhost", 1158, null, null, null, null, null, null, address);
        var nginx = renderer.render(hybridRequest("nginx", request)).blocks();
        assertTrue(nginx.stream().anyMatch(b -> "send_nginx".equals(b.id())
                && b.content().endsWith("'" + address + "'") && b.placeholders().isEmpty()));
        assertTrue(nginx.stream().noneMatch(b -> "configure_source".equals(b.id()) && b.content().contains(address)));
        assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(
                hybridRequest("hertzbeat_hybrid_collector", request)));
        for (String bad : List.of("file:///etc/test", "http://x/?password=y", "https://bad:0", "http://x/'",
                "http://127.0.0.999/a", "https://x:99999/a", "https://bad..name/a", "http://user:secret@localhost")) {
            var invalid = new HybridSetup("edge", "localhost", 1158, null, null, null, null, null, null, bad);
            assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(hybridRequest("nginx", invalid)), bad);
        }
    }

    private RenderRequest hybridRequest(String id, HybridSetup setup) {
        return hybridRequest(id, setup, null);
    }

    private RenderRequest hybridRequest(String id, HybridSetup setup, Launch launch) {
        return new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, id, null, null, null,
                Environment.VM, Platform.LINUX_ARM64, "server-primary", service(), new Setup(null, null, setup, launch, null));
    }

    @Test
    void matchesTheSharedInstanceLiterallyEvenWhenItContainsBashGlobsOrPercentEscapes() {
        var renderer = new InstrumentationGuideV2Renderer(
                catalog(), new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile())),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        var service = new ServiceIdentity("orders", "shop", "prod", "node*%2A", null);
        var file = new HybridSetup(null, null, null, null, null, null, null, "/var/log/orders/*.log", "orders", null);
        var setup = new Setup(null, null, file, new Launch("merge", null, null, null), null);
        var guide = renderer.render(new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, "hertzbeat_file_logs",
                null, null, null, Environment.VM, Platform.LINUX_ARM64, "server-primary", service, setup));
        String environment = guide.blocks().stream().filter(b -> b.id().equals("configure_environment"))
                .findFirst().orElseThrow().content();
        assertTrue(environment.contains("service.instance.id=node*%252A}\""));
        assertTrue(environment.contains("*,\"service.instance.id=node*%252A\",*) ;;"));
    }

    @Test
    void rejectsAnonymousHybridExportsBeforeGeneratingCommandsOrCheckingUnrelatedTraffic() {
        var server = serverProfile();
        var external = new IntakeProfile("external-none", IntakeKind.EXTERNAL_OTEL_COLLECTOR, Availability.AVAILABLE,
                Gateway.EXTERNAL, server.supportedTransports(), server.endpoints(), Authentication.NONE, null, null, null);
        var profiles = new InstrumentationIntakeProfileV2Service(() -> List.of(server, external));
        var renderer = new InstrumentationGuideV2Renderer(
                catalog(), profiles, new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        var detect = new InstrumentationDetectionV2Service(catalog(), profiles, ignored -> {
            throw new AssertionError("A disabled route must not perform a storage lookup");
        }, () -> DETECTED_AT);
        for (var id : List.of("hertzbeat_hybrid_collector", "hertzbeat_host_metrics", "hertzbeat_prometheus",
                "hertzbeat_file_logs", "nginx")) {
            for (boolean merging : List.of(false, true)) {
                boolean scrape = id.equals("hertzbeat_prometheus");
                boolean file = id.equals("hertzbeat_file_logs");
                var hybrid = new HybridSetup(merging ? null : "edge", merging ? null : "manager", merging ? null : 1158, null,
                        scrape || id.equals("hertzbeat_host_metrics") ? 15 : null, scrape ? "http://target:9090/metrics" : null,
                        scrape ? 5 : null, file ? "/var/log/orders/*.log" : null, file ? "orders" : null, null);
                var setup = new Setup(null, null, hybrid, merging ? new Launch("merge", null, null, null) : null, null);
                var failure = assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(
                        new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, id, null, null, null,
                                Environment.VM, Platform.LINUX_ARM64, external.id(), service(), setup)));
                assertEquals(InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_UNAVAILABLE, failure.errorCode(), id);
                var guide = renderer.render(new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, id, null, null, null,
                        Environment.VM, Platform.LINUX_ARM64, server.id(), service(), setup));
                assertTrue(guide.blocks().stream().anyMatch(b -> b.id().equals("configure_environment")
                        && b.content().contains("HERTZBEAT_OTLP_TOKEN=")), id);
                String environment = guide.blocks().stream().filter(b -> b.id().equals("configure_environment"))
                        .findFirst().orElseThrow().content();
                assertEquals(merging, environment.contains("${OTEL_RESOURCE_ATTRIBUTES:-service.name=checkout-api,"), id);
                boolean relay = id.equals("hertzbeat_hybrid_collector");
                assertEquals(merging && relay, environment.contains("FAIL: HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT"), id);
                assertEquals(merging && relay, environment.contains("FAIL: HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT"), id);
                boolean host = id.equals("hertzbeat_host_metrics");
                assertEquals(merging && host, environment.contains("FAIL: active host service.name"), id);
                if (merging) {
                    assertGuardedLoad(guide, "HERTZBEAT_OTLP_TOKEN");
                }
                for (String key : List.of("service.namespace", "deployment.environment.name", "service.instance.id")) {
                    boolean inherited = !relay && !(scrape && key.equals("service.instance.id"));
                    assertEquals(merging && inherited, environment.contains("FAIL: shared OTEL_RESOURCE_ATTRIBUTES " + key), id);
                }
            }
            var blocked = assertThrows(InstrumentationV2RequestException.class, () -> detect.detect(new DetectionRequest(
                    2, SourceKind.EXISTING_OPENTELEMETRY, id, null, null, null, Environment.VM, Platform.LINUX_ARM64,
                    service(), external.id(), STARTED_AT)));
            assertEquals(InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_UNAVAILABLE, blocked.errorCode(), id);
        }
    }

    private void assertGuardedLoad(RenderResponse guide, String variable) {
        String id = guide.recipeId();
        String base = "$HOME/.config/hertzbeat/checkout-api/" + id;
        String directory = base + "/cdc73748cc22b34c";
        String prepare = guide.blocks().stream().filter(b -> b.id().equals("configure_private_file"))
                .findFirst().orElseThrow().content();
        String load = guide.blocks().stream().filter(b -> b.id().equals("configure_load"))
                .findFirst().orElseThrow().content();
        assertTrue(prepare.contains("dir=\"" + directory + "\""), id);
        assertFalse(prepare.contains("dir=\"" + base + "\""), id);
        assertFalse(load.contains(base + "/otel.env"), id);
        assertTrue(load.startsWith("unset " + variable + "\nif ! . \"" + directory
                + "/otel.env\" || [[ -z \"${" + variable + ":-}\" ]]; then\n  unset " + variable + "\n"), id);
        assertTrue(load.contains("echo 'FAIL: check otel.env for " + variable + "' >&2"), id);
        assertTrue(load.endsWith("case $- in *i*) return 1 2>/dev/null ;; *) exit 1 ;; esac\nfi"), id);
    }

    @Test
    void isolatesMergedEnvironmentsByCanonicalServiceScopeAndIntakeProfile() {
        var primary = serverProfile();
        var other = new IntakeProfile("server-other", primary.kind(), primary.availability(), primary.gateway(),
                primary.supportedTransports(), primary.endpoints(), primary.authorizationHeader(), null, null);
        var renderer = new InstrumentationGuideV2Renderer(
                catalog(), new InstrumentationIntakeProfileV2Service(() -> List.of(primary, other)),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        String name = "shop/orders";
        var empty = new ServiceIdentity(name, null, null);
        String path = mergePath(renderer, empty, primary.id());
        assertEquals("dir=\"$HOME/.config/hertzbeat/shop@orders/opentelemetry_collector/9075f57674ab1064\"", path);
        assertEquals(path, mergePath(renderer, new ServiceIdentity(name, " ", "", " ", ""), primary.id()));
        var paths = new HashSet<String>();
        for (var scope : List.of(empty, new ServiceIdentity(name, "orders", null), new ServiceIdentity(name, null, "orders"),
                new ServiceIdentity(name, null, null, "node", null), new ServiceIdentity(name, null, null, null, "/cart"),
                new ServiceIdentity(name, "ab", "c"), new ServiceIdentity(name, "a", "bc"))) {
            assertTrue(paths.add(mergePath(renderer, scope, primary.id())));
        }
        assertTrue(paths.add(mergePath(renderer, empty, other.id())));
    }

    private String mergePath(InstrumentationGuideV2Renderer renderer, ServiceIdentity service, String profileId) {
        var setup = new Setup(null, null, null, new Launch("merge", null, null, null), null);
        var guide = renderer.render(new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, "opentelemetry_collector",
                null, null, null, Environment.VM, Platform.LINUX_ARM64, profileId, service, setup));
        return guide.blocks().stream().filter(b -> b.id().equals("configure_private_file"))
                .flatMap(b -> b.content().lines()).map(String::strip).filter(line -> line.startsWith("dir="))
                .findFirst().orElseThrow();
    }

    @Test
    void mergesOnlyTheChosenDestinationWithoutReplacingReadersOrReplayingSamples() {
        var renderer = new InstrumentationGuideV2Renderer(
                catalog(), new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile())),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        var targets = Map.of("vector", "checkout", "fluent_bit", "store.api", "syslog", "orders");
        var required = Map.of("vector", "inputs: ['checkout']", "logstash", "tcp {", "fluentd", "<store>",
                "fluent_bit", "match: 'store.api'", "syslog", "programname == 'orders'",
                "opentelemetry_collector", "otlp_http/hertzbeat", "hertzbeat_file_logs", "/var/log/store/*.log",
                "hertzbeat_prometheus", "http://127.0.0.1:19502/metrics");
        for (var id : required.keySet()) {
            var hybrid = switch (id) {
                case "hertzbeat_file_logs" -> new HybridSetup(null, null, null, null, null, null,
                        null, "/var/log/store/*.log", "cart", null);
                case "hertzbeat_prometheus" -> new HybridSetup(null, null, null, null, 15,
                        "http://127.0.0.1:19502/metrics", 5, null, null, null);
                default -> null;
            };
            var setup = new Setup(null, null, hybrid, new Launch("merge", targets.get(id), null, null), null);
            var output = renderer.render(new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, id, null, null, null,
                    Environment.VM, Platform.LINUX_ARM64, "server-primary", service(), setup));
            String text = output.blocks().stream().map(block -> block.content() == null ? "" : block.content())
                    .collect(java.util.stream.Collectors.joining("\n"));
            assertTrue(text.contains(required.get(id)), id);
            assertGuardedLoad(output, hybrid == null ? "HERTZBEAT_TOKEN" : "HERTZBEAT_OTLP_TOKEN");
            if (id.equals("fluentd")) {
                var store = output.blocks().stream().filter(b -> b.id().equals("merge_fluentd")).findFirst().orElseThrow();
                assertTrue(store.content().contains("  <buffer>\n    flush_interval 1s\n  </buffer>\n</store>"));
                assertFalse(store.content().contains("path "), "The added output must not reuse another store's buffer");
            }
            if (id.equals("logstash")) {
                assertTrue(output.blocks().stream().anyMatch(b -> "instrumentation.v2.note.logstash_bridge".equals(b.bodyKey())));
                assertTrue(text.contains("--config otel-logstash.yaml"));
            }
            for (var absent : List.of("read_from: beginning", "hertzbeat-sample.log", "stdin {}", "pos_file",
                    "export IDENTITY=", "MANAGER_HOST=", "wizard.yml", "HOST_METRICS_ENABLED=false")) {
                assertFalse(text.contains(absent), id + " must omit " + absent);
            }
            assertTrue(output.blocks().stream().noneMatch(b -> b.id().equals("create_sample") || b.id().equals("start_sender")));
        }
    }

    @Test
    void sendsThroughTheLoopbackReceiverWithoutSharingTheUpstreamToken() {
        var renderer = new InstrumentationGuideV2Renderer(
                catalog(), new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile())),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        for (String id : List.of("hertzbeat_hybrid_collector", "opentelemetry_collector")) {
            var hybrid = id.startsWith("hertzbeat_")
                    ? new HybridSetup("edge", "manager", 1158, null, null, null, null, null, null, null) : null;
            var guide = renderer.render(new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, id, null, null, null,
                    Environment.VM, Platform.LINUX_ARM64, "server-primary", service(), new Setup(null, null, hybrid, null, null)));
            for (var transport : List.of("http", "grpc")) {
                String probe = guide.blocks().stream().filter(block -> block.id().equals("probe_" + transport))
                        .findFirst().orElseThrow().content();
                assertTrue(probe.contains(transport.equals("http") ? "127.0.0.1:4318" : "127.0.0.1:4317"));
                assertFalse(probe.contains("Authorization"));
                assertFalse(probe.contains("HERTZBEAT_TOKEN"));
                assertTrue(probe.contains(service().name()));
                assertTrue(probe.contains("service.namespace"));
                assertTrue(probe.contains("deployment.environment.name"));
                assertTrue(probe.contains("--metrics 1") && probe.contains("--logs 1") && probe.contains("--traces 1"));
            }
        }
    }

    @Test
    void rendersFromResolvedProfileWithoutSecretMaterialOrCallerEndpoint() throws Exception {
        InstrumentationCatalogV2Service catalog = catalog();
        InstrumentationIntakeProfileV2Service profiles =
                new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile()));
        InstrumentationGuideV2Renderer renderer = new InstrumentationGuideV2Renderer(
                catalog,
                profiles,
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));

        var response = renderer.render(new RenderRequest(
                2,
                SourceKind.EXISTING_OPENTELEMETRY,
                "opentelemetry_collector",
                null,
                null,
                null,
                null,
                null,
                "server-primary",
                service(), null));

        assertEquals("https://otel.example.test/v1", response.intakeProfile()
                .endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());
        String rendered = response.blocks().stream()
                .map(block -> block.content() == null ? "" : block.content())
                .collect(java.util.stream.Collectors.joining("\n"));
        assertTrue(rendered.contains("https://otel.example.test/v1"));
        assertTrue(rendered.contains("${HERTZBEAT_TOKEN}"));
        assertTrue(rendered.contains("otlp_http/hertzbeat"));
        assertTrue(rendered.contains("pipelines:"));
        assertFalse(response.blocks().stream()
                .anyMatch(block -> block.type() == BlockType.WARNING));
        String json = new ObjectMapper().writeValueAsString(response);
        assertFalse(json.contains("secret-value"));
        assertFalse(json.contains("entityId"));
    }

    @Test
    void rendersStableWarningForPlaintextAuthorizationWithoutRejectingProfile() {
        InstrumentationCatalogV2Service catalog = catalog();
        IntakeProfile plaintext = new IntakeProfile(
                "collector:loopback",
                IntakeKind.HERTZBEAT_COLLECTOR,
                Availability.AVAILABLE,
                Gateway.COLLECTOR,
                List.of(OtlpTransport.HTTP_PROTOBUF),
                Map.of(
                        OtlpTransport.HTTP_PROTOBUF,
                        new IntakeEndpoint("http://127.0.0.1:4318", TransportSecurity.PLAINTEXT)),
                "Authorization",
                "loopback",
                null);
        InstrumentationGuideV2Renderer renderer = new InstrumentationGuideV2Renderer(
                catalog,
                new InstrumentationIntakeProfileV2Service(() -> List.of(plaintext)),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));

        var response = renderer.render(new RenderRequest(
                2,
                SourceKind.EXISTING_OPENTELEMETRY,
                "opentelemetry_collector",
                null,
                null,
                null,
                null,
                null,
                "collector:loopback",
                service(), null));

        assertEquals(Availability.AVAILABLE, response.intakeProfile().availability());
        assertEquals("plaintext_transport_warning", response.blocks().getFirst().id());
        assertEquals(BlockType.WARNING, response.blocks().getFirst().type());
        assertEquals(
                "instrumentation.v2.warning.plaintext_authorization",
                response.blocks().getFirst().bodyKey());
        assertTrue(response.blocks().stream()
                .filter(block -> block.content() != null)
                .anyMatch(block -> block.content().contains("http://127.0.0.1:4318")));
    }

    @Test
    void rendersPinnedExternalQuickStartWithSafeCleanup() {
        InstrumentationIntakeProfileV2Service profiles =
                new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile()));
        var response = new InstrumentationGuideV2Renderer(
                catalog(),
                profiles,
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official())).render(new RenderRequest(
                2,
                SourceKind.QUICK_START,
                "opentelemetry_telemetrygen",
                null,
                null,
                null,
                Environment.VM,
                Platform.LINUX_AMD64,
                "server-primary",
                service(), null));

        assertTrue(response.blocks().getFirst().content().contains("telemetrygen@v0.167.0"));
        assertTrue(response.blocks().stream().anyMatch(block -> block.content() != null
                && block.content().contains("rm -rf -- .hertzbeat-telemetrygen")));
        assertEquals(
                response.blocks().size(),
                new HashSet<>(response.blocks().stream().map(block -> block.id()).toList()).size());
        assertTrue(response.components().stream().allMatch(component -> !component.bundledWithHertzBeat()));
    }

    @Test
    void rendersCollectorIdentityRequiredByScopedDetectionForApplicationAndQuickStart() {
        IntakeProfile collector = collectorProfile();
        InstrumentationIntakeProfileV2Service profiles =
                new InstrumentationIntakeProfileV2Service(() -> List.of(collector));
        InstrumentationCatalogV2Service catalog = catalog();
        InstrumentationGuideV2Renderer renderer = new InstrumentationGuideV2Renderer(
                catalog,
                profiles,
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));

        var application = renderer.render(new RenderRequest(
                2,
                SourceKind.APPLICATION,
                "java_spring_boot_zero_code",
                null,
                null,
                null,
                Environment.VM,
                Platform.LINUX_AMD64,
                collector.id(),
                service(), null));
        var quickStart = renderer.render(new RenderRequest(
                2,
                SourceKind.QUICK_START,
                "opentelemetry_telemetrygen",
                null,
                null,
                null,
                Environment.VM,
                Platform.LINUX_AMD64,
                collector.id(),
                service(), null));

        assertTrue(renderedContent(application).contains("hertzbeat.collector.id=loopback"));
        assertTrue(renderedContent(quickStart)
                .contains("--otlp-attributes 'hertzbeat.collector.id=\"loopback\"'"));
    }

    @Test
    void rendersInstanceIdentityRequiredByScopedApplicationDetection() {
        InstrumentationCatalogV2Service catalog = catalog();
        InstrumentationGuideV2Renderer renderer = new InstrumentationGuideV2Renderer(
                catalog,
                new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile())),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        for (Platform platform : List.of(Platform.LINUX_AMD64, Platform.LINUX_ARM64)) {
            var response = renderer.render(new RenderRequest(
                    2, SourceKind.APPLICATION, "java_java_jar_zero_code", null, null, null,
                    Environment.VM, platform, serverProfile().id(),
                    new ServiceIdentity("checkout", "commerce", "prod", "checkout-01", "/orders/{id}"), null));

            assertTrue(renderedContent(response).contains("service.instance.id=checkout-01"));
            assertFalse(renderedContent(response).contains("http.route="));
        }
    }

    @Test
    void rejectsInstanceIdentityThatCannotRoundTripThroughResourceAttributes() {
        InstrumentationCatalogV2Service catalog = catalog();
        InstrumentationGuideV2Renderer renderer = new InstrumentationGuideV2Renderer(
                catalog,
                new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile())),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        for (String instance : List.of("checkout,service.name=other", "checkout=other")) {
            var exception = assertThrows(InstrumentationV2RequestException.class, () -> renderer.render(
                    new RenderRequest(
                            2, SourceKind.APPLICATION, "java_java_jar_zero_code", null, null, null,
                            Environment.VM, Platform.LINUX_AMD64, serverProfile().id(),
                            new ServiceIdentity("checkout", "commerce", "prod", instance, null), null)));
            assertEquals(
                    org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException
                            .ErrorCode.CONTEXT_INVALID,
                    exception.errorCode());
        }
    }

    @Test
    void doesNotInventCollectorIdentityForServerOrExternalProfiles() {
        IntakeProfile external = new IntakeProfile(
                "external-west",
                IntakeKind.EXTERNAL_OTEL_COLLECTOR,
                Availability.AVAILABLE,
                Gateway.EXTERNAL,
                List.of(OtlpTransport.HTTP_PROTOBUF),
                Map.of(
                        OtlpTransport.HTTP_PROTOBUF,
                        new IntakeEndpoint("https://external.example.test:4318", TransportSecurity.TLS)),
                "Authorization",
                null,
                null);
        for (IntakeProfile profile : List.of(serverProfile(), external)) {
            InstrumentationIntakeProfileV2Service profiles =
                    new InstrumentationIntakeProfileV2Service(() -> List.of(profile));
            InstrumentationCatalogV2Service catalog = catalog();
            InstrumentationGuideV2Renderer renderer = new InstrumentationGuideV2Renderer(
                    catalog,
                    profiles,
                    new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));

            var application = renderer.render(new RenderRequest(
                    2,
                    SourceKind.APPLICATION,
                    "java_spring_boot_zero_code",
                    null,
                    null,
                    null,
                    Environment.VM,
                    Platform.LINUX_AMD64,
                    profile.id(),
                    service(), null));
            var quickStart = renderer.render(new RenderRequest(
                    2,
                    SourceKind.QUICK_START,
                    "opentelemetry_telemetrygen",
                    null,
                    null,
                    null,
                    Environment.VM,
                    Platform.LINUX_AMD64,
                    profile.id(),
                    service(), null));

            assertFalse(renderedContent(application).contains("hertzbeat.collector.id"));
            assertFalse(renderedContent(quickStart).contains("hertzbeat.collector.id"));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"logstash", "fluent_bit", "fluentd", "syslog", "nginx", "vector"})
    void rendersCatalogSourceTemplateAndDetectsOnlyItsDeclaredSignals(String recipe) {
        InstrumentationIntakeProfileV2Service profiles =
                new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile()));
        InstrumentationGuideV2Renderer renderer = new InstrumentationGuideV2Renderer(
                catalog(),
                profiles,
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));

        var rendered = renderer.render(new RenderRequest(
                2,
                SourceKind.EXISTING_OPENTELEMETRY,
                recipe,
                null,
                null,
                null,
                Environment.VM,
                Platform.LINUX_ARM64,
                "server-primary",
                service(), "nginx".equals(recipe) ? new Setup(null, null,
                        new HybridSetup("edge", "manager", 1158, null, null, null, null, null, null, null), null, null) : null));
        String guide = rendered.blocks().stream()
                .map(block -> block.content() == null ? "" : block.content())
                .collect(java.util.stream.Collectors.joining("\n"));
        assertTrue(guide.contains("service.namespace"));

        var store = (org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore)
                ignored -> new DetectionSnapshot(Map.of(
                        Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000L),
                        Signal.LOGS, SignalObservation.received(STARTED_AT + 1_000L),
                        Signal.TRACES, SignalObservation.received(STARTED_AT + 1_000L)));
        var detected = new InstrumentationDetectionV2Service(
                catalog(), profiles, store, () -> DETECTED_AT).detect(new DetectionRequest(
                2,
                SourceKind.EXISTING_OPENTELEMETRY,
                recipe,
                null,
                null,
                null,
                Environment.VM,
                Platform.LINUX_ARM64,
                service(),
                "server-primary",
                STARTED_AT));
        assertEquals(DetectionStatus.UNSUPPORTED, detected.signals().get(Signal.METRICS).status());
        assertEquals(DetectionStatus.RECEIVED, detected.signals().get(Signal.LOGS).status());
        assertEquals(DetectionStatus.UNSUPPORTED, detected.signals().get(Signal.TRACES).status());
    }

    @Test
    void rejectsRetiredSourceBeforeStorageQuery() {
        AtomicInteger queries = new AtomicInteger();
        InstrumentationDetectionV2Service detection = new InstrumentationDetectionV2Service(
                catalog(),
                new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile())),
                ignored -> {
                    queries.incrementAndGet();
                    return new DetectionSnapshot(Map.of());
                },
                () -> DETECTED_AT);

        assertThrows(InstrumentationV2RequestException.class, () -> detection.detect(new DetectionRequest(
                2,
                SourceKind.EXISTING_OPENTELEMETRY,
                "http_logs",
                null,
                null,
                null,
                Environment.VM,
                Platform.LINUX_ARM64,
                service(),
                "server-primary",
                STARTED_AT)));
        assertEquals(0, queries.get());
    }

    @Test
    void defaultsToExplicitAvailableServerAndRejectsUnavailableProfile() {
        IntakeProfile unavailable = new IntakeProfile(
                "collector:edge",
                IntakeKind.HERTZBEAT_COLLECTOR,
                Availability.UNAVAILABLE,
                null,
                List.of(),
                Map.of(),
                null,
                "edge",
                ErrorCode.UNAVAILABLE);
        InstrumentationIntakeProfileV2Service profiles =
                new InstrumentationIntakeProfileV2Service(() -> List.of(unavailable, serverProfile()));

        assertEquals("server-primary", profiles.profiles().defaultProfileId());
        InstrumentationV2RequestException exception = assertThrows(
                InstrumentationV2RequestException.class, () -> profiles.requireAvailable("collector:edge"));
        assertEquals(
                InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_UNAVAILABLE,
                exception.errorCode());
    }

    @Test
    void onlyPrometheusRequiresSamplesFromTheTarget() {
        AtomicReference<DetectionCriteria> criteria = new AtomicReference<>();
        var profiles = new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile()));
        var detector = new InstrumentationDetectionV2Service(catalog(), profiles, scope -> {
            criteria.set(scope);
            return new DetectionSnapshot(Map.of());
        }, () -> DETECTED_AT);

        for (String id : List.of("hertzbeat_prometheus", "hertzbeat_host_metrics", "hertzbeat_hybrid_collector")) {
            detector.detect(new DetectionRequest(2, SourceKind.EXISTING_OPENTELEMETRY, id, null, null, null,
                    Environment.VM, Platform.LINUX_ARM64, service(), "server-primary", STARTED_AT));
            assertEquals(id.equals("hertzbeat_prometheus"), criteria.get().excludePrometheusScrapeMetrics(), id);
        }
    }

    @Test
    void scopesEveryDetectionSignalAndRejectsOutOfWindowGlobalEvidence() {
        AtomicReference<DetectionCriteria> criteria = new AtomicReference<>();
        var store = (org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore)
                scope -> {
                    criteria.set(scope);
                    return new DetectionSnapshot(Map.of(
                            Signal.METRICS, SignalObservation.received(STARTED_AT + 1_000L),
                            Signal.LOGS, SignalObservation.received(STARTED_AT - 1L),
                            Signal.TRACES, SignalObservation.error(DetectionErrorCode.STORAGE_QUERY_FAILED, null)));
                };
        InstrumentationIntakeProfileV2Service profiles =
                new InstrumentationIntakeProfileV2Service(() -> List.of(serverProfile()));
        InstrumentationDetectionV2Service service = new InstrumentationDetectionV2Service(
                catalog(), profiles, store, () -> DETECTED_AT);

        var response = service.detect(new DetectionRequest(
                2,
                SourceKind.QUICK_START,
                "opentelemetry_telemetrygen",
                null,
                null,
                null,
                Environment.VM,
                Platform.LINUX_AMD64,
                service(),
                "server-primary",
                STARTED_AT));

        assertEquals(new DetectionCriteria(
                "checkout-api", "commerce", "prod", null, "checkout-7d9", "/checkout/{id}",
                STARTED_AT, DETECTED_AT), criteria.get());
        assertEquals(DetectionStatus.RECEIVED, response.signals().get(Signal.METRICS).status());
        assertEquals(DetectionStatus.WAITING, response.signals().get(Signal.LOGS).status());
        assertEquals(DetectionStatus.ERROR, response.signals().get(Signal.TRACES).status());
        assertEquals("server-primary", response.context().intakeProfileId());
        assertNull(response.context().collectorId());
        assertEquals(STARTED_AT + 120_000L, response.context().windowEndAt());
    }

    private IntakeProfile serverProfile() {
        return new IntakeProfile(
                "server-primary",
                IntakeKind.SERVER,
                Availability.AVAILABLE,
                Gateway.SERVER,
                List.of(OtlpTransport.HTTP_PROTOBUF),
                Map.of(
                        OtlpTransport.HTTP_PROTOBUF,
                        new IntakeEndpoint("https://otel.example.test/v1", TransportSecurity.TLS)),
                "Authorization",
                null,
                null);
    }

    private IntakeProfile collectorProfile() {
        return new IntakeProfile(
                "collector:loopback",
                IntakeKind.HERTZBEAT_COLLECTOR,
                Availability.AVAILABLE,
                Gateway.COLLECTOR,
                List.of(OtlpTransport.HTTP_PROTOBUF),
                Map.of(
                        OtlpTransport.HTTP_PROTOBUF,
                        new IntakeEndpoint("http://127.0.0.1:4318", TransportSecurity.PLAINTEXT)),
                "Authorization",
                "loopback",
                null);
    }

    private String renderedContent(
            org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderResponse response) {
        return response.blocks().stream()
                .map(block -> block.content() == null ? "" : block.content())
                .collect(java.util.stream.Collectors.joining("\n"));
    }

    private ServiceIdentity service() {
        return new ServiceIdentity("checkout-api", "commerce", "prod", "checkout-7d9", "/checkout/{id}");
    }

    private InstrumentationCatalogV2Service catalog() {
        return new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
    }
}
