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

package org.apache.hertzbeat.startup.instrumentation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.base.dao.GeneralConfigDao;
import org.apache.hertzbeat.common.entity.manager.GeneralConfig;
import org.apache.hertzbeat.common.entity.manager.Collector;
import org.apache.hertzbeat.manager.dao.CollectorDao;
import org.apache.hertzbeat.manager.instrumentation.intake.CollectorIntakeAdvertisementReader;
import org.apache.hertzbeat.manager.pojo.dto.CollectorInstrumentationIntake;
import org.apache.hertzbeat.manager.pojo.dto.PublicAccessConfig;
import org.apache.hertzbeat.manager.pojo.dto.PublicAccessConfigRequest;
import org.apache.hertzbeat.manager.service.PublicAccessConfigService;
import org.apache.hertzbeat.manager.service.impl.PublicAccessGeneralConfigServiceImpl;
import org.apache.hertzbeat.manager.setup.config.SetupInstallationPaths;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Environment;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Platform;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.guide.InstrumentationGuideAdapterRegistry;
import org.apache.hertzbeat.observability.instrumentation.service.InstrumentationCatalogService;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.SourceKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.HybridSetup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.RenderRequest;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Availability;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.DiscoveryStatus;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.ErrorCode;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Gateway;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeKind;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeProfile;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.OtlpTransport;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.TransportSecurity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationApplicationGuideV2Adapter;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationCatalogV2Service;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationGuideV2Renderer;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationIntakeProfileV2Service;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;

class ManagerInstrumentationIntakeProfileStoreTest {

    @TempDir
    private Path installationRoot;

    @Test
    void onePublicAccessSnapshotControlsProfileQuotaAndMapping() {
        PublicAccessConfigService publicAccess = mock(PublicAccessConfigService.class);
        when(publicAccess.getConfig()).thenReturn(
                new PublicAccessConfig(null, "https://updated.example.test/api/otlp", null),
                new PublicAccessConfig(null, null, null));
        CollectorDao dao = emptyDao();
        var store = new ManagerInstrumentationIntakeProfileStore(dao,
                mock(CollectorIntakeAdvertisementReader.class), configuredServer(), unconfiguredExternal(), publicAccess);

        IntakeProfile server = profile(store.profiles(), "server-direct");

        assertEquals(Availability.AVAILABLE, server.availability());
        assertEquals("https://updated.example.test/api/otlp", server.endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());
        verify(publicAccess).getConfig();
        verify(dao).findAll(org.springframework.data.domain.PageRequest.of(
                0, 127, org.springframework.data.domain.Sort.by("name").ascending()));
    }

    @Test
    void savedPublicEndpointsReachDiscoveryAndRenderingWithoutRebindingStartupProperties() {
        GeneralConfigDao dao = publicAccessDao();
        PublicAccessGeneralConfigServiceImpl publicAccess = publicAccess(dao);
        var store = new ManagerInstrumentationIntakeProfileStore(emptyDao(),
                mock(CollectorIntakeAdvertisementReader.class), configuredServer(), unconfiguredExternal(), publicAccess);
        assertEquals("https://server.example.test/api/otlp", profile(store.profiles(), "server-direct")
                .endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());

        saveEndpoints(publicAccess, "https://updated.example.test/api/otlp", "https://updated.example.test:4317");
        IntakeProfile updated = profile(store.profiles(), "server-direct");
        assertEquals("https://updated.example.test/api/otlp", updated.endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());
        assertEquals("https://updated.example.test:4317", updated.endpoints().get(OtlpTransport.GRPC).url());
        assertEquals(Authentication.BEARER_TOKEN, updated.authentication());
        assertNull(updated.collectorId());
        String content = renderContent(store);
        assertTrue(content.contains("https://updated.example.test/api/otlp"));
        assertFalse(content.contains("https://server.example.test/api/otlp"));

        saveEndpoints(publicAccess, "https://second.example.test/api/otlp", null);
        assertEquals("https://second.example.test/api/otlp", profile(store.profiles(), "server-direct")
                .endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());
        var recreated = new ManagerInstrumentationIntakeProfileStore(emptyDao(),
                mock(CollectorIntakeAdvertisementReader.class), configuredServer(), unconfiguredExternal(), publicAccess(dao));
        assertEquals(profile(store.profiles(), "server-direct"), profile(recreated.profiles(), "server-direct"));
    }

    @Test
    void clearingPublicEndpointsRetiresOldTransportsAndNeverRendersStaleAddresses() {
        PublicAccessGeneralConfigServiceImpl publicAccess = publicAccess(publicAccessDao());
        var store = new ManagerInstrumentationIntakeProfileStore(emptyDao(),
                mock(CollectorIntakeAdvertisementReader.class), configuredServer(), unconfiguredExternal(), publicAccess);
        saveEndpoints(publicAccess, null, "https://grpc-only.example.test:4317");
        IntakeProfile grpc = profile(store.profiles(), "server-direct");
        assertEquals(List.of(OtlpTransport.GRPC), grpc.supportedTransports());
        assertEquals("https://grpc-only.example.test:4317", grpc.endpoints().get(OtlpTransport.GRPC).url());

        saveEndpoints(publicAccess, null, null);
        IntakeProfile cleared = profile(store.profiles(), "server-direct");
        assertEquals(Availability.UNAVAILABLE, cleared.availability());
        assertEquals(ErrorCode.ADVERTISEMENT_INVALID, cleared.errorCode());
        assertEquals(Map.of(), cleared.endpoints());
        assertNull(new InstrumentationIntakeProfileV2Service(store).profiles().defaultProfileId());
        assertThrows(InstrumentationV2RequestException.class,
                () -> renderContent(store));
    }

    @Test
    void ordinaryPublicAccessSaveMaterializesManagedServerDefaultsAfterSetupSkippedInternalSettings() {
        PublicAccessGeneralConfigServiceImpl publicAccess = publicAccess(publicAccessDao());
        saveEndpoints(publicAccess, "https://updated.example.test/api/otlp", null);

        for (ServerInstrumentationIntakeProperties properties : List.of(
                unconfiguredServer(),
                new ServerInstrumentationIntakeProperties("", null, null, ""),
                new ServerInstrumentationIntakeProperties(" ", null, null, " "))) {
            var store = new ManagerInstrumentationIntakeProfileStore(emptyDao(),
                    mock(CollectorIntakeAdvertisementReader.class), properties, unconfiguredExternal(), publicAccess);
            var discovery = new InstrumentationIntakeProfileV2Service(store).profiles();
            assertEquals(DiscoveryStatus.AVAILABLE, discovery.status());
            assertEquals("server-direct", discovery.defaultProfileId());
            IntakeProfile server = profile(discovery.profiles(), "server-direct");
            assertEquals(Availability.AVAILABLE, server.availability());
            assertEquals("https://updated.example.test/api/otlp",
                    server.endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());
            assertEquals(Authentication.BEARER_TOKEN, server.authentication());
            assertEquals("Authorization", server.authorizationHeader());
            assertNull(server.errorCode());
            assertNull(server.collectorId());
        }
    }

    @Test
    void partiallyExplicitOrExplicitlyInvalidServerSettingsStillFailClosed() {
        PublicAccessConfigService publicAccess = mock(PublicAccessConfigService.class);
        when(publicAccess.getConfig()).thenReturn(
                new PublicAccessConfig(null, "https://server.example.test/api/otlp", null));
        for (ServerInstrumentationIntakeProperties properties : List.of(
                new ServerInstrumentationIntakeProperties("server-direct", null, null, null),
                new ServerInstrumentationIntakeProperties(null, null, null, "bearer_token"),
                new ServerInstrumentationIntakeProperties("server?token=secret", null, null, "bearer_token"),
                new ServerInstrumentationIntakeProperties("server-direct", null, null, "basic"))) {
            var store = new ManagerInstrumentationIntakeProfileStore(emptyDao(),
                    mock(CollectorIntakeAdvertisementReader.class), properties, unconfiguredExternal(), publicAccess);
            IntakeProfile invalid = store.profiles().getFirst();
            assertEquals(Availability.UNAVAILABLE, invalid.availability());
            assertEquals(ErrorCode.ADVERTISEMENT_INVALID, invalid.errorCode());
            assertNull(invalid.authentication());
            assertNull(invalid.authorizationHeader());
            assertNull(invalid.collectorId());
            assertEquals(Map.of(), invalid.endpoints());
            assertFalse(invalid.toString().contains("secret"));
        }
    }

    private GeneralConfigDao publicAccessDao() {
        GeneralConfigDao dao = mock(GeneralConfigDao.class);
        AtomicReference<GeneralConfig> row = new AtomicReference<>();
        when(dao.findByType("public_access")).thenAnswer(ignored -> row.get());
        when(dao.save(any(GeneralConfig.class))).thenAnswer(invocation -> {
            row.set(invocation.getArgument(0));
            return row.get();
        });
        return dao;
    }

    private PublicAccessGeneralConfigServiceImpl publicAccess(GeneralConfigDao dao) {
        return new PublicAccessGeneralConfigServiceImpl(dao, new MockEnvironment()
                .withProperty(SetupInstallationPaths.ROOT_PROPERTY, installationRoot.toString())
                .withProperty("hertzbeat.instrumentation.server.otlp-http-endpoint",
                        configuredServer().otlpHttpEndpoint()));
    }

    private void saveEndpoints(PublicAccessGeneralConfigServiceImpl service, String http, String grpc) {
        PublicAccessConfigRequest request = new PublicAccessConfigRequest();
        request.setServerOtlpHttpEndpoint(http);
        request.setServerOtlpGrpcEndpoint(grpc);
        service.saveAndGetConfig(request);
    }

    private String renderContent(ManagerInstrumentationIntakeProfileStore store) {
        InstrumentationCatalogV2Service catalog = new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        var renderer = new InstrumentationGuideV2Renderer(catalog, new InstrumentationIntakeProfileV2Service(store),
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        return renderer.render(new RenderRequest(2, SourceKind.EXISTING_OPENTELEMETRY, "opentelemetry_collector",
                        null, null, null, null, null, "server-direct",
                        new ServiceIdentity("checkout-api", "commerce", "prod", "checkout-1", "/checkout"), null))
                .blocks().stream().map(block -> block.content() == null ? "" : block.content())
                .collect(java.util.stream.Collectors.joining("\n"));
    }

    private ManagerInstrumentationIntakeProfileStore store(CollectorDao dao, CollectorIntakeAdvertisementReader reader,
            ServerInstrumentationIntakeProperties server, ExternalOtelCollectorIntakeProperties external) {
        PublicAccessConfigService publicAccess = mock(PublicAccessConfigService.class);
        when(publicAccess.getConfig()).thenReturn(new PublicAccessConfig(null,
                server.otlpHttpEndpoint(), server.otlpGrpcEndpoint()));
        return new ManagerInstrumentationIntakeProfileStore(dao, reader, server, external, publicAccess);
    }


    @Test
    void mapsGlobalServerAndCollectorDestinationsSeparately() {
        Collector loopback = collector("loopback");
        Collector edge = collector("edge");
        CollectorDao dao = mock(CollectorDao.class);
        CollectorIntakeAdvertisementReader reader = mock(CollectorIntakeAdvertisementReader.class);
        when(dao.findAll(any(Pageable.class))).thenReturn(new PageImpl<>(List.of(loopback, edge)));
        when(reader.read(loopback)).thenReturn(availableLoopback());
        when(reader.read(edge)).thenReturn(CollectorInstrumentationIntake.unavailable(
                "edge", CollectorInstrumentationIntake.ErrorCode.INTAKE_ADVERTISEMENT_UNAVAILABLE));

        var profiles = store(
                dao, reader, configuredServer(), unconfiguredExternal()).profiles();

        assertEquals(3, profiles.size());
        IntakeProfile serverProfile = profile(profiles, "server-direct");
        assertEquals(IntakeKind.SERVER, serverProfile.kind());
        assertEquals("https://server.example.test/api/otlp", serverProfile
                .endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());
        assertEquals(Authentication.BEARER_TOKEN, serverProfile.authentication());
        assertEquals("Authorization", serverProfile.authorizationHeader());
        assertEquals(TransportSecurity.TLS, serverProfile
                .endpoints().get(OtlpTransport.HTTP_PROTOBUF).security());
        assertNull(serverProfile.collectorId());

        IntakeProfile collectorProfile = profile(profiles, "collector:loopback");
        assertEquals(IntakeKind.HERTZBEAT_COLLECTOR, collectorProfile.kind());
        assertEquals(Availability.AVAILABLE, collectorProfile.availability());
        assertEquals("loopback", collectorProfile.collectorId());
        assertEquals("http://127.0.0.1:4318", collectorProfile
                .endpoints().get(OtlpTransport.HTTP_PROTOBUF).url());
        assertEquals(TransportSecurity.PLAINTEXT, collectorProfile
                .endpoints().get(OtlpTransport.HTTP_PROTOBUF).security());

        IntakeProfile unavailableCollector = profile(profiles, "collector:edge");
        assertEquals(IntakeKind.HERTZBEAT_COLLECTOR, unavailableCollector.kind());
        assertEquals(Availability.UNAVAILABLE, unavailableCollector.availability());
        assertEquals("edge", unavailableCollector.collectorId());
        assertTrue(unavailableCollector.endpoints().isEmpty());
    }

    @Test
    void invalidCollectorAdvertisementCannotCreateAnImplicitServerDestination() {
        Collector edge = collector("edge");
        CollectorDao dao = mock(CollectorDao.class);
        CollectorIntakeAdvertisementReader reader = mock(CollectorIntakeAdvertisementReader.class);
        when(dao.findAll(any(Pageable.class))).thenReturn(new PageImpl<>(List.of(edge)));
        when(reader.read(edge)).thenReturn(CollectorInstrumentationIntake.unavailable(
                "edge", CollectorInstrumentationIntake.ErrorCode.INTAKE_ADVERTISEMENT_INVALID));

        var profiles = store(dao, reader, unconfiguredServer(), unconfiguredExternal()).profiles();

        assertEquals(1, profiles.size());
        IntakeProfile profile = profile(profiles, "collector:edge");
        assertEquals(IntakeKind.HERTZBEAT_COLLECTOR, profile.kind());
        assertEquals(Availability.UNAVAILABLE, profile.availability());
        assertEquals(ErrorCode.ADVERTISEMENT_INVALID, profile.errorCode());
        assertTrue(profile.endpoints().isEmpty());
    }

    @Test
    void serverProfileIdCollisionCannotCreateAnAmbiguousCollectorDestination() {
        Collector loopback = collector("loopback");
        CollectorDao dao = mock(CollectorDao.class);
        CollectorIntakeAdvertisementReader reader = mock(CollectorIntakeAdvertisementReader.class);
        when(dao.findAll(any(Pageable.class))).thenReturn(new PageImpl<>(List.of(loopback)));
        when(reader.read(loopback)).thenReturn(availableLoopback());
        ServerInstrumentationIntakeProperties collidingServer = new ServerInstrumentationIntakeProperties(
                "collector:loopback", "https://server.example.test/api/otlp", null, "bearer_token");

        var profiles = store(
                dao, reader, collidingServer, unconfiguredExternal()).profiles();

        assertEquals(2, profiles.size());
        IntakeProfile serverProfile = profile(profiles, "server:configured");
        assertEquals(IntakeKind.SERVER, serverProfile.kind());
        assertEquals(Availability.UNAVAILABLE, serverProfile.availability());
        assertEquals(ErrorCode.ADVERTISEMENT_INVALID, serverProfile.errorCode());
        assertEquals(Availability.AVAILABLE, profile(profiles, "collector:loopback").availability());
    }

    @Test
    void appendsConfiguredExternalProfileAndExistingRendererSelectsIt() {
        CollectorDao dao = mock(CollectorDao.class);
        CollectorIntakeAdvertisementReader reader = mock(CollectorIntakeAdvertisementReader.class);
        when(dao.findAll(any(Pageable.class))).thenReturn(new PageImpl<>(List.of()));
        var store = store(
                dao,
                reader,
                configuredServer(),
                new ExternalOtelCollectorIntakeProperties(
                        "external-west",
                        "http://otel.example.test:4318",
                        "https://otel.example.test:4317",
                        "bearer_token"));
        InstrumentationIntakeProfileV2Service profiles = new InstrumentationIntakeProfileV2Service(store);

        var discovery = profiles.profiles();
        assertEquals(2, discovery.profiles().size());
        assertEquals("server-direct", discovery.defaultProfileId());
        var external = discovery.profiles().stream()
                .filter(profile -> profile.id().equals("external-west"))
                .findFirst()
                .orElseThrow();
        assertEquals("external-west", external.id());
        assertEquals(IntakeKind.EXTERNAL_OTEL_COLLECTOR, external.kind());
        assertEquals(Gateway.EXTERNAL, external.gateway());
        assertEquals(List.of(OtlpTransport.HTTP_PROTOBUF, OtlpTransport.GRPC),
                external.supportedTransports());
        assertEquals(Authentication.BEARER_TOKEN, external.authentication());
        assertEquals("Authorization", external.authorizationHeader());
        assertNull(external.collectorId());
        assertEquals(TransportSecurity.PLAINTEXT,
                external.endpoints().get(OtlpTransport.HTTP_PROTOBUF).security());
        assertEquals(TransportSecurity.TLS, external.endpoints().get(OtlpTransport.GRPC).security());

        InstrumentationCatalogV2Service catalog =
                new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        var renderer = new InstrumentationGuideV2Renderer(
                catalog,
                profiles,
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
        var rendered = renderer.render(new RenderRequest(
                2,
                SourceKind.EXISTING_OPENTELEMETRY,
                "opentelemetry_collector",
                null,
                null,
                null,
                null,
                null,
                "external-west",
                new ServiceIdentity("checkout-api", "commerce", "prod", "checkout-1", "/checkout"), null));

        assertEquals("external-west", rendered.intakeProfile().id());
        assertEquals(IntakeKind.EXTERNAL_OTEL_COLLECTOR, rendered.intakeProfile().kind());
        String content = rendered.blocks().stream()
                .map(block -> block.content() == null ? "" : block.content())
                .collect(java.util.stream.Collectors.joining("\n"));
        assertTrue(content.contains("http://otel.example.test:4318"));
        assertTrue(content.contains("${HERTZBEAT_TOKEN}"));
        assertFalse(content.contains("secret-value"));
    }

    @Test
    void invalidExternalConfigurationReturnsOnlyStableNonSecretFailure() {
        for (String endpoint : List.of(
                "ftp://otel.example.test:4318",
                "http://user:secret@otel.example.test:4318",
                "https://otel.example.test:4318/v1?token=secret-value",
                "https://otel.example.test:4318/v1#secret-value",
                "otel.example.test:4318")) {
            var profile = store(
                            emptyDao(),
                            mock(CollectorIntakeAdvertisementReader.class),
                            unconfiguredServer(),
                            new ExternalOtelCollectorIntakeProperties(
                                    "external-west", endpoint, null, "bearer_token"))
                    .profiles()
                    .getFirst();

            assertEquals("external-west", profile.id());
            assertEquals(IntakeKind.EXTERNAL_OTEL_COLLECTOR, profile.kind());
            assertEquals(Availability.UNAVAILABLE, profile.availability());
            assertEquals(ErrorCode.ADVERTISEMENT_INVALID, profile.errorCode());
            assertEquals(Map.of(), profile.endpoints());
            assertNull(profile.gateway());
            assertNull(profile.authentication());
            assertNull(profile.authorizationHeader());
            assertFalse(profile.toString().contains(endpoint));
            assertFalse(profile.toString().contains("secret-value"));
        }
    }

    @Test
    void externalAuthenticationIsExplicitBoundedAndSecretFree() throws Exception {
        var none = store(
                        emptyDao(),
                        mock(CollectorIntakeAdvertisementReader.class),
                        unconfiguredServer(),
                        new ExternalOtelCollectorIntakeProperties(
                                "external-none",
                                "http://otel.example.test:4318",
                                null,
                                "none"))
                .profiles()
                .getFirst();

        assertEquals(Availability.AVAILABLE, none.availability());
        assertEquals(Authentication.NONE, none.authentication());
        assertNull(none.authorizationHeader());
        assertEquals(
                "{\"id\":\"external-none\",\"kind\":\"external_otel_collector\","
                        + "\"availability\":\"available\",\"gateway\":\"external\","
                        + "\"supportedTransports\":[\"http_protobuf\"],"
                        + "\"endpoints\":{\"http_protobuf\":{\"url\":\"http://otel.example.test:4318\","
                        + "\"security\":\"plaintext\"}},\"authentication\":\"none\"}",
                new ObjectMapper().writeValueAsString(none));

        for (String authentication : List.of("", "basic", "Bearer secret-value")) {
            var invalid = store(
                            emptyDao(),
                            mock(CollectorIntakeAdvertisementReader.class),
                            unconfiguredServer(),
                            new ExternalOtelCollectorIntakeProperties(
                                    "external-invalid",
                                    "https://otel.example.test:4318",
                                    null,
                                    authentication))
                    .profiles()
                    .getFirst();
            assertEquals(Availability.UNAVAILABLE, invalid.availability());
            assertEquals(ErrorCode.ADVERTISEMENT_INVALID, invalid.errorCode());
            assertNull(invalid.authentication());
            assertNull(invalid.authorizationHeader());
            if (!authentication.isEmpty()) {
                assertFalse(invalid.toString().contains(authentication));
            }
            assertFalse(new ObjectMapper().writeValueAsString(invalid).contains("secret-value"));
        }
    }

    @Test
    void anonymousExternalCollectorRejectsHybridAndOmitsBearerMaterialForAllOtherRecipes() {
        ExternalOtelCollectorIntakeProperties properties = new ExternalOtelCollectorIntakeProperties(
                "external-none",
                "http://otel.example.test:4318",
                null,
                "none");
        InstrumentationGuideV2Renderer renderer = renderer(properties);
        ServiceIdentity service = new ServiceIdentity(
                "checkout-api", "commerce", "prod", "checkout-1", "/checkout");
        Set<String> managed = Set.of("hertzbeat_hybrid_collector", "hertzbeat_host_metrics",
                "hertzbeat_prometheus", "hertzbeat_file_logs", "nginx");
        InstrumentationCatalogV2Service catalog =
                new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        for (var recipe : catalog.catalog().recipes()) {
            var request = new RenderRequest(
                    2, recipe.kind(), recipe.id(), recipe.language(), recipe.framework(), recipe.method(),
                    Environment.VM, Platform.LINUX_ARM64, "external-none", service, setupFor(recipe.id()));
            if (managed.contains(recipe.id())) {
                var error = assertThrows(InstrumentationV2RequestException.class,
                        () -> renderer.render(request), recipe.id());
                assertEquals(InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_UNAVAILABLE,
                        error.errorCode(), recipe.id());
                continue;
            }
            var rendered = renderer.render(request);
            String content = rendered.blocks().stream()
                    .map(block -> block.content() == null ? "" : block.content())
                    .collect(java.util.stream.Collectors.joining("\n"));
            assertEquals(Map.of(), rendered.secretPlaceholders(), request.recipeId());
            assertFalse(content.contains("${HERTZBEAT_TOKEN}"), request.recipeId());
            assertFalse(content.contains("Authorization"), request.recipeId());
            for (var block : rendered.blocks()) {
                String text = block.content() == null ? "" : block.content();
                if ("configure_exporter".equals(block.id()) && "bash".equals(block.language())) {
                    // A reused shell must forget the previous receiver's bearer header.
                    String reset = "unset OTEL_EXPORTER_OTLP_HEADERS\n";
                    assertTrue(text.startsWith(reset), request.recipeId());
                    text = text.substring(reset.length());
                }
                assertFalse(text.contains("OTEL_EXPORTER_OTLP_HEADERS"), request.recipeId() + "/" + block.id());
            }
            assertFalse(content.contains("token:"), request.recipeId());
            assertFalse(rendered.blocks().stream()
                    .anyMatch(block -> "plaintext_transport_warning".equals(block.id())),
                    request.recipeId());
        }

        var bearerGo = renderer(new ExternalOtelCollectorIntakeProperties(
                        "external-bearer",
                        "http://otel.example.test:4318",
                        null,
                        "bearer_token"))
                .render(new RenderRequest(
                        2,
                        SourceKind.APPLICATION,
                        "go_ebpf_preview",
                        org.apache.hertzbeat.observability.instrumentation.api
                                .InstrumentationApiContract.Language.GO,
                        org.apache.hertzbeat.observability.instrumentation.api
                                .InstrumentationApiContract.Framework.GO_GENERIC,
                        org.apache.hertzbeat.observability.instrumentation.api
                                .InstrumentationApiContract.Method.EBPF,
                        Environment.KUBERNETES,
                        Platform.LINUX_AMD64,
                        "external-bearer",
                        service, setupFor("go_ebpf_preview")));
        String bearerGoContent = bearerGo.blocks().stream()
                .map(block -> block.content() == null ? "" : block.content())
                .collect(java.util.stream.Collectors.joining("\n"));
        assertTrue(bearerGoContent.contains("OTEL_EXPORTER_OTLP_HEADERS"));
        assertTrue(bearerGoContent.contains("Authorization"));
        assertTrue(bearerGoContent.contains("${HERTZBEAT_TOKEN}"));
        assertEquals(1, bearerGo.secretPlaceholders().size());
    }

    @Test
    void absentConfigurationCreatesNoProfileWhileIncompleteOrUnsafeIdUsesSafeFailureId() {
        assertTrue(store(
                        emptyDao(), mock(CollectorIntakeAdvertisementReader.class),
                        unconfiguredServer(), unconfiguredExternal())
                .profiles()
                .isEmpty());

        var incomplete = store(
                        emptyDao(),
                        mock(CollectorIntakeAdvertisementReader.class),
                        unconfiguredServer(),
                        new ExternalOtelCollectorIntakeProperties(
                                "external-west", null, null, "bearer_token"))
                .profiles()
                .getFirst();
        assertEquals("external-west", incomplete.id());
        assertEquals(ErrorCode.ADVERTISEMENT_INVALID, incomplete.errorCode());

        var unsafeId = store(
                        emptyDao(),
                        mock(CollectorIntakeAdvertisementReader.class),
                        unconfiguredServer(),
                        new ExternalOtelCollectorIntakeProperties(
                                "external?token=secret-value",
                                "https://otel.example.test:4318",
                                null,
                                "bearer_token"))
                .profiles()
                .getFirst();
        assertEquals("external:configured", unsafeId.id());
        assertEquals(ErrorCode.ADVERTISEMENT_INVALID, unsafeId.errorCode());
        assertFalse(unsafeId.toString().contains("secret-value"));
    }

    @Test
    void profileIdCollisionCannotInvalidateTheDiscoveryResponse() {
        CollectorDao dao = mock(CollectorDao.class);
        CollectorIntakeAdvertisementReader reader = mock(CollectorIntakeAdvertisementReader.class);
        when(dao.findAll(any(Pageable.class))).thenReturn(new PageImpl<>(List.of()));
        var store = store(
                dao,
                reader,
                configuredServer(),
                new ExternalOtelCollectorIntakeProperties(
                        "server-direct",
                        "https://otel.example.test:4318",
                        null,
                        "bearer_token"));

        var discovery = new InstrumentationIntakeProfileV2Service(store).profiles();

        assertEquals(2, discovery.profiles().size());
        assertEquals("server-direct", discovery.defaultProfileId());
        assertEquals("external:configured", discovery.profiles().get(1).id());
        assertEquals(Availability.UNAVAILABLE, discovery.profiles().get(1).availability());
        assertEquals(ErrorCode.ADVERTISEMENT_INVALID, discovery.profiles().get(1).errorCode());
    }

    private Collector collector(String name) {
        Collector collector = new Collector();
        collector.setName(name);
        return collector;
    }

    private CollectorDao emptyDao() {
        CollectorDao dao = mock(CollectorDao.class);
        when(dao.findAll(any(Pageable.class))).thenReturn(new PageImpl<>(List.of()));
        return dao;
    }

    private ExternalOtelCollectorIntakeProperties unconfiguredExternal() {
        return new ExternalOtelCollectorIntakeProperties(null, null, null, null);
    }

    private ServerInstrumentationIntakeProperties unconfiguredServer() {
        return new ServerInstrumentationIntakeProperties(null, null, null, null);
    }

    private ServerInstrumentationIntakeProperties configuredServer() {
        return new ServerInstrumentationIntakeProperties(
                "server-direct", "https://server.example.test/api/otlp", null, "bearer_token");
    }

    private IntakeProfile profile(List<IntakeProfile> profiles, String profileId) {
        return profiles.stream()
                .filter(profile -> profile.id().equals(profileId))
                .findFirst()
                .orElseThrow();
    }

    private InstrumentationGuideV2Renderer renderer(ExternalOtelCollectorIntakeProperties properties) {
        InstrumentationCatalogV2Service catalog =
                new InstrumentationCatalogV2Service(new InstrumentationCatalogService());
        InstrumentationIntakeProfileV2Service profiles = new InstrumentationIntakeProfileV2Service(
                store(
                        emptyDao(), mock(CollectorIntakeAdvertisementReader.class), unconfiguredServer(), properties));
        return new InstrumentationGuideV2Renderer(
                catalog,
                profiles,
                new InstrumentationApplicationGuideV2Adapter(InstrumentationGuideAdapterRegistry.official()));
    }

    private CollectorInstrumentationIntake availableLoopback() {
        return new CollectorInstrumentationIntake(
                1,
                "loopback",
                CollectorInstrumentationIntake.State.AVAILABLE,
                CollectorInstrumentationIntake.Gateway.COLLECTOR,
                List.of(CollectorInstrumentationIntake.Capability.OTLP_HTTP_PROTOBUF),
                "http://127.0.0.1:4318",
                null,
                "Authorization",
                null);
    }

    private Setup setupFor(String id) {
        if ("python_django_zero_code".equals(id)) {
            return new Setup(null, null, null, null, "orders.settings");
        }
        if ("go_ebpf_preview".equals(id)) {
            return new Setup(null, "/opt/checkout", null, null, null);
        }
        if (!id.startsWith("hertzbeat_") && !"nginx".equals(id)) {
            return null;
        }
        boolean prometheus = id.equals("hertzbeat_prometheus");
        boolean file = id.equals("hertzbeat_file_logs");
        return new Setup(null, null, new HybridSetup("edge", "manager", 1158, null,
                prometheus || id.equals("hertzbeat_host_metrics") ? 15 : null,
                prometheus ? "http://app:8080/metrics" : null, prometheus ? 3 : null,
                file ? "/var/log/orders/*.log" : null, file ? "orders" : null, null), null, null);
    }
}
