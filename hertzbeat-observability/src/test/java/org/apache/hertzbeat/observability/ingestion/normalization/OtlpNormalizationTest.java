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


package org.apache.hertzbeat.observability.ingestion.normalization;

import static org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind.ENVIRONMENT;
import static org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind.RESOURCE;
import static org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind.SERVICE;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.metrics.v1.Gauge;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.NumberDataPoint;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.metrics.v1.ScopeMetrics;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Collectors;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Rule;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Selector;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.junit.jupiter.api.Test;

class OtlpNormalizationTest {

    private static final String PREFIX = "hertzbeat.normalization.";
    private static final String ENV = "deployment.environment.name";
    private static final String LEGACY_ENV = "deployment.environment";

    private final OtlpNormalization normalization = new OtlpNormalization(5, OtlpRenameRules.compile(List.of(
            new Rule("endpoint", RESOURCE, true, new Selector("legacy", "retail", "prod", null),
                    "(GET) /orders/[0-9]+", "$1 /orders/{id}"),
            new Rule("service", SERVICE, true, new Selector(null, "retail", null, null), "legacy", "checkout"),
            new Rule("environment", ENVIRONMENT, true, new Selector("checkout", "retail", null, null),
                    "prod|production", "production"))));

    @Test
    void preservesReportedResourceBeforeRemappingAndResolvesEnvironmentFromNewService() {
        var original = resource("retail");
        var span = Span.newBuilder().setName("http request").addAttributes(attribute("http.route", "/orders/42"))
                .addAttributes(attribute("http.request.method", "GET"))
                .addAttributes(attribute(WarehouseConstants.APM_NORMALIZED_RESOURCE, "spoofed")).build();
        var request = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .setResource(original).addScopeSpans(ScopeSpans.newBuilder().addSpans(span))).build();

        var result = normalization.apply(request).getResourceSpans(0);
        var identity = strings(result.getResource().getAttributesList());
        var operation = result.getScopeSpans(0).getSpans(0);
        var endpoint = strings(operation.getAttributesList());
        assertEquals("checkout", identity.get("service.name"));
        assertEquals("production", identity.get(ENV));
        assertEquals("production", identity.get(LEGACY_ENV));
        assertFalse(identity.containsKey("hertzbeat.entity_id"));
        assertEquals("legacy", identity.get(PREFIX + "service.original"));
        assertEquals("service", identity.get(PREFIX + "service.rule_id"));
        assertEquals("environment", identity.get(PREFIX + "environment.rule_id"));
        assertEquals("5", identity.get(PREFIX + "revision"));
        assertEquals("http request", operation.getName());
        assertEquals("GET /orders/{id}", endpoint.get(WarehouseConstants.APM_NORMALIZED_RESOURCE));
        assertEquals("GET /orders/42", endpoint.get(PREFIX + "resource.original"));
        assertEquals("endpoint", endpoint.get(PREFIX + "resource.rule_id"));
        assertEquals("5", endpoint.get(PREFIX + "revision"));

        var changes = normalization.preview(strings(original.getAttributesList()), "GET /orders/42");
        assertEquals(List.of("endpoint", "service", "environment"),
                changes.stream().map(OtlpNormalization.Change::ruleId).toList());
    }

    @Test
    void remapsTheSameReportedIdentityInMetricsAndLogsWithoutMetricProvenanceLabels() {
        var resource = resource("retail");
        var metrics = ExportMetricsServiceRequest.newBuilder().addResourceMetrics(
                ResourceMetrics.newBuilder().setResource(resource)).build();
        var logs = ExportLogsServiceRequest.newBuilder().addResourceLogs(
                ResourceLogs.newBuilder().setResource(resource)).build();

        var metricAttributes = strings(normalization.apply(metrics).getResourceMetrics(0).getResource().getAttributesList());
        var logAttributes = strings(normalization.apply(logs).getResourceLogs(0).getResource().getAttributesList());
        for (var attrs : List.of(metricAttributes, logAttributes)) {
            assertEquals("checkout", attrs.get("service.name"));
            assertEquals("production", attrs.get(ENV));
        }
        assertFalse(metricAttributes.keySet().stream().anyMatch(key -> key.startsWith(PREFIX)));
        assertEquals("legacy", logAttributes.get(PREFIX + "service.original"));
        assertEquals("prod", logAttributes.get(PREFIX + "environment.original"));
    }

    @Test
    void ignoresOtherNamespacesAndRemovesClientSuppliedProvenanceWithoutRules() {
        var resource = resource("control");
        var request = ExportLogsServiceRequest.newBuilder()
                .addResourceLogs(ResourceLogs.newBuilder().setResource(resource)).build();

        for (var policy : List.of(OtlpNormalization.empty(), normalization)) {
            var result = strings(policy.apply(request).getResourceLogs(0).getResource().getAttributesList());
            assertEquals("legacy", result.get("service.name"));
            assertFalse(result.keySet().stream().anyMatch(key -> key.startsWith(PREFIX)));
        }
    }

    @Test
    void enrichesEffectiveIdentityFromCatalogAndAttributesAndPreservesReportedValues() {
        var selector = new Selector("checkout", "retail", "production", null);
        var renamed = OtlpRenameRules.compile(List.of(
                new Rule("rename", SERVICE, true, null, "legacy", "checkout"),
                new Rule("env", ENVIRONMENT, true, null, "prod", "production")));
        var tags = OtlpTagRules.compile(List.of(
                new OtlpTagRules.Rule("team", true, selector, "team.name", OtlpTagRules.Source.CATALOG,
                        "team", Set.of(OtlpTagRules.Signal.LOGS, OtlpTagRules.Signal.METRICS)),
                new OtlpTagRules.Rule("cost", true, selector, "cost.center", OtlpTagRules.Source.ATTRIBUTE,
                        "billing.code", Set.of(OtlpTagRules.Signal.METRICS)),
                new OtlpTagRules.Rule("system", true, selector, "system.name", OtlpTagRules.Source.FIXED,
                        "site", Set.of(OtlpTagRules.Signal.LOGS))));
        var scope = new OtlpTagRules.Service("checkout", "retail", "production");
        var catalogReads = new AtomicInteger();
        var policy = new OtlpNormalization(8, renamed, tags, services -> {
            assertEquals(Set.of(scope), services);
            catalogReads.incrementAndGet();
            return Map.of(scope, Map.of("team", "Catalog Team"));
        });
        var input = resource("retail").toBuilder().addAttributes(attribute("billing.code", "ops-01")).build();
        var logs = ExportLogsServiceRequest.newBuilder()
                .addResourceLogs(ResourceLogs.newBuilder().setResource(input))
                .addResourceLogs(ResourceLogs.newBuilder().setResource(
                        input.toBuilder().addAttributes(attribute("team.name", "Agent Team"))))
                .addResourceLogs(ResourceLogs.newBuilder().setResource(
                        input.toBuilder().addAttributes(attribute("service.instance.id", "different")))).build();
        var enriched = policy.apply(logs);
        assertEquals(1, catalogReads.get());
        var fromCatalog = strings(enriched.getResourceLogs(0).getResource().getAttributesList());
        assertEquals("Catalog Team", fromCatalog.get("team.name"));
        assertEquals("catalog", fromCatalog.get(PREFIX + "tag_source.team.name"));
        assertEquals("site", fromCatalog.get("system.name"));
        assertFalse(fromCatalog.containsKey("cost.center"));
        var fromAgent = strings(enriched.getResourceLogs(1).getResource().getAttributesList());
        assertEquals("Agent Team", fromAgent.get("team.name"));
        assertFalse(fromAgent.containsKey(PREFIX + "tag_source.team.name"));
        var reconstructed = OtlpNormalization.reportedEvidence(fromCatalog);
        assertFalse(reconstructed.containsKey("team.name"));
        assertEquals("legacy", reconstructed.get("service.name"));

        var metrics = ExportMetricsServiceRequest.newBuilder().addResourceMetrics(
                ResourceMetrics.newBuilder().setResource(input).addScopeMetrics(ScopeMetrics.newBuilder()
                .addMetrics(Metric.newBuilder().setName("sample").setGauge(Gauge.newBuilder()
                .addDataPoints(NumberDataPoint.newBuilder().setAsInt(2).addAttributes(attribute("team_name", "Point Team"))))))).build();
        var metric = policy.apply(metrics).getResourceMetrics(0).getScopeMetrics(0).getMetrics(0);
        assertEquals(Map.of("team_name", "Point Team", "cost.center", "ops-01"),
                strings(metric.getGauge().getDataPoints(0).getAttributesList()));
    }

    @Test
    void migratesOnlySelectedSdkIntegrationNamesAndRetainsTheRecordedPeer() {
        var attributes = List.of(attribute("_dd.base_service", "checkout"), attribute("service.name", "sqlite"),
                attribute("component", "sqlite"), attribute("_dd.svc_src", "sqlite"), attribute("db.system", "sqlite"));
        var client = Span.newBuilder().setName("sqlite.query").setKind(Span.SpanKind.SPAN_KIND_CLIENT).addAllAttributes(attributes);
        var manual = Span.newBuilder().setName("custom.dispatch").setKind(Span.SpanKind.SPAN_KIND_CLIENT)
                .addAttributes(attribute("_dd.base_service", "checkout")).addAttributes(attribute("service.name", "manual-payments"))
                .addAttributes(attribute("_dd.svc_src", "m"));
        var request = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .setResource(Resource.newBuilder().addAttributes(attribute("service.name", "checkout")))
                .addScopeSpans(ScopeSpans.newBuilder().addSpans(client).addSpans(manual))).build();
        var selective = new IntegrationOverrides(false, Set.of(new IntegrationOverrides.Name("checkout", "sqlite")));
        for (var selection : List.of(selective, new IntegrationOverrides(true, Set.of()))) {
            var policy = new OtlpNormalization(17, OtlpRenameRules.compile(List.of()), OtlpTagRules.compile(List.of()),
                    ignored -> Map.of(), selection);
            var output = policy.apply(request).getResourceSpans(0);
            assertEquals("checkout", strings(output.getResource().getAttributesList()).get("service.name"));
            var migrated = strings(output.getScopeSpans(0).getSpans(0).getAttributesList());
            assertEquals("checkout", migrated.get("service.name"));
            assertEquals("sqlite", migrated.get(PREFIX + "integration.original"));
            assertEquals("17", migrated.get(PREFIX + "revision"));
            assertEquals("sqlite", migrated.get("db.system"));
            assertEquals(manual.build(), output.getScopeSpans(0).getSpans(1));
        }
        var kept = OtlpNormalization.empty().apply(request).getResourceSpans(0).getScopeSpans(0);
        assertEquals("sqlite", strings(kept.getSpans(0).getAttributesList()).get("service.name"));
        assertFalse(strings(kept.getSpans(0).getAttributesList()).containsKey(PREFIX + "integration.original"));
        assertEquals(manual.build(), kept.getSpans(1));
    }

    private static Resource resource(String namespace) {
        return Resource.newBuilder().addAttributes(attribute("service.name", "legacy"))
                .addAttributes(attribute("service.namespace", namespace))
                .addAttributes(attribute(LEGACY_ENV, "prod"))
                .addAttributes(attribute("hertzbeat.entity_id", "44"))
                .addAttributes(attribute(PREFIX + "service.original", "spoofed")).build();
    }

    private static KeyValue attribute(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }

    private static Map<String, String> strings(List<KeyValue> attributes) {
        return attributes.stream().collect(Collectors.toMap(KeyValue::getKey, attr -> attr.getValue().getStringValue()));
    }
}
