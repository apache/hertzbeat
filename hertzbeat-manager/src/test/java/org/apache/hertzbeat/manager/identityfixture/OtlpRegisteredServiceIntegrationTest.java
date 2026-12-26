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

package org.apache.hertzbeat.manager.identityfixture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.entity.manager.EntityIdentity;
import org.apache.hertzbeat.common.entity.manager.ObserveEntity;
import org.apache.hertzbeat.manager.dao.EntityIdentityDao;
import org.apache.hertzbeat.manager.dao.ObserveEntityDao;
import org.apache.hertzbeat.manager.dao.ServiceAssignmentDao;
import org.apache.hertzbeat.manager.gateway.observability.ManagerObservabilityInventoryQueryService;
import org.apache.hertzbeat.manager.gateway.observability.ManagerObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.manager.service.entity.EntityGovernanceStateService;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorBindQueryService;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceQueryService;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceRegistry;
import org.apache.hertzbeat.observability.ingestion.enricher.OtlpEntityIdentityResolver;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.transaction.annotation.Transactional;

@ExtendWith(SpringExtension.class)
@ContextConfiguration(classes = EntityIdentityWorkspaceRepositoryIntegrationTest.TestConfiguration.class)
@Transactional
class OtlpRegisteredServiceIntegrationTest {

    @PersistenceContext
    private EntityManager entityManager;

    private final EntityGovernanceStateService governance = mock(EntityGovernanceStateService.class);

    private OtlpEntityIdentityResolver resolver;

    @BeforeEach
    void setUp(@Autowired ObserveEntityDao entities, @Autowired EntityIdentityDao identities,
               @Autowired ServiceAssignmentDao assignments) {
        var identityQuery = new EntityIdentityQueryService(identities);
        var gateway = new ManagerObservabilityWorkspaceQueryGateway(identityQuery,
                new EntityWorkspaceQueryService(entities, new ObservedServiceRegistry(entities, identityQuery, assignments)),
                mock(EntityMonitorBindQueryService.class),
                mock(ManagerObservabilityInventoryQueryService.class), governance);
        resolver = new OtlpEntityIdentityResolver(List.of(gateway));
    }

    @Test
    void attributesAllThreeSignalsToTheRegisteredServiceWithoutIdentityRows() {
        register(71, "shop", "service", "store", "checkout");
        register(72, "shop", "service", "backoffice", "checkout");
        register(73, "other", "service", "store", "checkout");
        register(74, "shop", "host", "store", "checkout");
        Resource checkout = resource("store", "checkout");
        var metrics = ExportMetricsServiceRequest.newBuilder()
                .addResourceMetrics(ResourceMetrics.newBuilder().setResource(checkout)).build();
        var logs = ExportLogsServiceRequest.newBuilder()
                .addResourceLogs(ResourceLogs.newBuilder().setResource(checkout)).build();
        var traces = ExportTraceServiceRequest.newBuilder()
                .addResourceSpans(ResourceSpans.newBuilder().setResource(checkout)).build();

        Map<String, String> expected = Map.of("service.name", "checkout", "service.namespace", "store",
                "hertzbeat.entity_id", "71", "hertzbeat.entity_type", "service", "hertzbeat.entity_name", "Service 71");
        assertEquals(expected, attributes(resolver.enrichMetrics(metrics, "shop").getResourceMetrics(0).getResource()));
        assertEquals(expected, attributes(resolver.enrichLogs(logs, "shop").getResourceLogs(0).getResource()));
        assertEquals(expected, attributes(resolver.enrichTraces(traces, "shop").getResourceSpans(0).getResource()));
        assertEquals(Optional.of("73"), resolver.resolveEntityId(attributes(checkout), "other"));
        assertEquals(Optional.of("72"), resolve("backoffice", "checkout"));
        assertTrue(resolve("unknown", "checkout").isEmpty());
    }

    @Test
    void preservesResourceOrderAcrossRegisteredUnknownAndCanonicalHostMatches() {
        register(81, "shop", "service", "store", "checkout");
        register(82, "shop", "host", null, "worker");
        identity(82, "host.name", "worker");
        Resource unknown = resource("store", "unknown");
        Resource host = Resource.newBuilder().addAttributes(attribute("host.name", "worker")).build();
        Resource checkout = resource("store", "checkout");
        var logs = ExportLogsServiceRequest.newBuilder();
        for (var resource : List.of(unknown, checkout, host, checkout)) {
            logs.addResourceLogs(ResourceLogs.newBuilder().setResource(resource));
        }

        var enriched = resolver.enrichLogs(logs.build(), "shop");
        assertEquals(unknown, enriched.getResourceLogs(0).getResource());
        assertEquals("81", attributes(enriched.getResourceLogs(1).getResource()).get("hertzbeat.entity_id"));
        assertEquals("82", attributes(enriched.getResourceLogs(2).getResource()).get("hertzbeat.entity_id"));
        assertEquals(enriched.getResourceLogs(1), enriched.getResourceLogs(3));
    }

    @Test
    void refusesToPickAnAliasOverAnotherServiceWithTheSameLogicalIdentity() {
        register(91, "shop", "service", "store", "payments");
        identity(91, "service.name", "billing");
        assertEquals(Optional.of("91"), resolve("store", "billing"));
        assertTrue(resolve("store", "payments").isEmpty());

        register(92, "shop", "service", "store", "billing");
        assertTrue(resolve("store", "billing").isEmpty());
        verify(governance).saveDiscoveryGovernanceActivity(argThat(activity ->
                "identity_conflict".equals(activity.getAction()) && activity.getEntityRefs().size() == 2), eq("shop"));
    }

    @Test
    void resolvesSharedServiceNamesPerDeploymentEnvironment() {
        register(101, "shop", "service", "internal", "payments");
        identity(101, "service.name", "billing");
        identity(101, "service.namespace", "store");
        identity(101, "deployment.environment.name", "prod");
        register(102, "shop", "service", "store", "billing");
        identity(102, "deployment.environment.name", "staging");
        var logs = ExportLogsServiceRequest.newBuilder();
        for (String environment : List.of("prod", "STAGING", "other")) {
            Resource resource = resource("store", "billing").toBuilder()
                    .addAttributes(attribute("deployment.environment.name", environment)).build();
            logs.addResourceLogs(ResourceLogs.newBuilder().setResource(resource));
        }

        var enriched = resolver.enrichLogs(logs.build(), "shop");
        assertEquals("101", attributes(enriched.getResourceLogs(0).getResource()).get("hertzbeat.entity_id"));
        assertEquals("102", attributes(enriched.getResourceLogs(1).getResource()).get("hertzbeat.entity_id"));
        assertEquals(logs.getResourceLogs(2), enriched.getResourceLogs(2));
        assertTrue(resolve("store", "billing").isEmpty());
    }

    @Test
    void matchesUnqualifiedNamesWithoutFoldingTheCaseOfCatalogKeys() {
        register(111, "shop", "service", null, "Checkout");
        register(112, "shop", "service", null, "checkout");
        assertEquals(Optional.of("111"), resolver.resolveEntityId(Map.of("service.name", " Checkout "), "shop"));
        assertEquals(Optional.of("112"), resolve(" ", "checkout"));
        assertTrue(resolve("store", "checkout").isEmpty());
        assertTrue(resolver.resolveEntityId(Map.of("service.name", "CHECKOUT"), "shop").isEmpty());
    }

    private Optional<String> resolve(String namespace, String name) {
        return resolver.resolveEntityId(attributes(resource(namespace, name)), "shop");
    }

    private void register(long id, String workspace, String type, String namespace, String name) {
        entityManager.persist(ObserveEntity.builder().id(id).workspaceId(workspace).type(type).namespace(namespace)
                .name(name).displayName("Service " + id).status("active").source("test").build());
    }

    private void identity(long id, String key, String value) {
        entityManager.persist(EntityIdentity.builder().entityId(id).identityType("otel_resource").identityKey(key)
                .identityValue(value).normalizedValue(value).priority(100).primaryIdentity(true).build());
    }

    private Resource resource(String namespace, String name) {
        return Resource.newBuilder().addAttributes(attribute("service.name", name))
                .addAttributes(attribute("service.namespace", namespace)).build();
    }

    private KeyValue attribute(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }

    private Map<String, String> attributes(Resource resource) {
        return resource.getAttributesList().stream()
                .collect(Collectors.toMap(KeyValue::getKey, attribute -> attribute.getValue().getStringValue()));
    }
}
