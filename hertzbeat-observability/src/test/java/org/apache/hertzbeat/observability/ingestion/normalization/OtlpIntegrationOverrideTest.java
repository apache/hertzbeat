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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.protobuf.ByteString;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.InstrumentationScope;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

class OtlpIntegrationOverrideTest {

    private static final String OBSERVED = "hertzbeat.normalization.integration.observed_at";
    private static final String INPUT_HASH = "hertzbeat.normalization.integration.input_hash";
    private static final String REVISION = "hertzbeat.normalization.revision";

    @Test
    void stampsAnEligibleUnmigratedSpanAndReplacesClientOrderingEvidence() {
        var span = Span.newBuilder().setName("sqlite.query")
                .addAttributes(attr("service.name", "sqlite")).addAttributes(attr("_dd.base_service", "checkout"))
                .addAttributes(attr("_dd.svc_src", "sqlite")).addAttributes(attr(OBSERVED, "1"))
                .addAttributes(attr(INPUT_HASH, "forged")).addAttributes(attr(REVISION, "999")).build();
        var request = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .setResource(Resource.newBuilder().addAttributes(attr("service.name", "checkout")))
                .addScopeSpans(ScopeSpans.newBuilder().addSpans(span))).build();

        var result = OtlpNormalization.empty().apply(request).getResourceSpans(0).getScopeSpans(0).getSpans(0);
        var fields = strings(result.getAttributesList());
        assertEquals("sqlite", fields.get("service.name"));
        assertEquals("0", fields.get(REVISION));
        assertTrue(Long.parseLong(fields.getOrDefault(OBSERVED, "0")) > 1, "missing intake observation time");
        assertTrue(fields.getOrDefault(INPUT_HASH, "").matches("[0-9a-f]{64}"), "missing reported input fingerprint");
    }

    @Test
    void splitsOnlySelectedLegacySpansBeforeFullServiceRenaming() {
        var selected = legacySpan("checkout", "java-jdbc");
        var manual = legacySpan("checkout", "m");
        var other = legacySpan("billing", "java-jdbc");
        var scope = ScopeSpans.newBuilder().setScope(InstrumentationScope.newBuilder().setName("Datadog").setVersion("1.20"))
                .setSchemaUrl("scope-schema").addSpans(selected).addSpans(manual).addSpans(other);
        var raw = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .setResource(Resource.newBuilder().addAttributes(attr("service.name", "postgres"))
                        .addAttributes(attr("service.namespace", "retail")).addAttributes(attr("hertzbeat.entity_id", "77")))
                .setSchemaUrl("resource-schema").addScopeSpans(scope)).build();
        var rules = OtlpRenameRules.compile(List.of(new OtlpRenameRules.Rule("base-name", OtlpRenameRules.Kind.SERVICE,
                true, null, "checkout", "orders")));
        var pair = new IntegrationOverrides.Name("checkout", "postgres");
        var policy = new OtlpNormalization(14, rules, OtlpTagRules.compile(List.of()), ignored -> Map.of(),
                new IntegrationOverrides(false, Set.of(pair)));

        var result = policy.apply(raw);
        var batches = result.getResourceSpansList().stream().collect(Collectors.toMap(
                b -> strings(b.getResource().getAttributesList()).get("service.name"), b -> b));
        assertEquals(Set.of("orders", "postgres"), batches.keySet());
        var migrated = batches.get("orders");
        assertEquals("resource-schema", migrated.getSchemaUrl());
        assertEquals("scope-schema", migrated.getScopeSpans(0).getSchemaUrl());
        assertEquals(scope.getScope(), migrated.getScopeSpans(0).getScope());
        assertEquals(1, migrated.getScopeSpans(0).getSpansCount());
        var fields = strings(migrated.getScopeSpans(0).getSpans(0).getAttributesList());
        assertEquals("orders", fields.get("service.name"));
        assertEquals("postgres", fields.get("hertzbeat.normalization.integration.original"));
        assertEquals("postgresql", fields.get("db.system"));
        assertEquals("checkout", strings(migrated.getResource().getAttributesList()).get("hertzbeat.normalization.service.original"));
        assertFalse(strings(migrated.getResource().getAttributesList()).containsKey("hertzbeat.entity_id"));
        var retained = batches.get("postgres").getScopeSpans(0);
        assertEquals(2, retained.getSpansCount());
        assertEquals(manual, retained.getSpans(0));
        assertTrue(strings(retained.getSpans(1).getAttributesList()).containsKey(OBSERVED));
    }

    @Test
    void retriesOfReportedInputKeepTheirFingerprintAcrossEitherPolicyTransition() {
        var span = legacySpan("checkout", "sqlite").toBuilder().setName("sqlite.query")
                .setTraceId(ByteString.copyFromUtf8("1234567890123456")).setSpanId(ByteString.copyFromUtf8("12345678"))
                .addAttributes(attr("service.name", "sqlite")).build();
        var scope = ScopeSpans.newBuilder().setScope(InstrumentationScope.newBuilder().setName("Datadog")).addSpans(span);
        var batch = ResourceSpans.newBuilder().setSchemaUrl("resource-schema").addScopeSpans(scope)
                .setResource(Resource.newBuilder().addAttributes(attr("service.name", "checkout")));
        var on = new OtlpNormalization(21, OtlpRenameRules.compile(List.of()), OtlpTagRules.compile(List.of()),
                ignored -> Map.of(), new IntegrationOverrides(true, Set.of()));

        for (var policies : List.of(List.of(OtlpNormalization.empty(), on), List.of(on, OtlpNormalization.empty()))) {
            var first = fields(policies.get(0), batch);
            var retry = fields(policies.get(1), batch);
            assertEquals(first.get(INPUT_HASH), retry.get(INPUT_HASH));
            assertTrue(Long.parseLong(first.get(OBSERVED)) < Long.parseLong(retry.get(OBSERVED)));
            assertNotEquals(first.get("service.name"), retry.get("service.name"));
        }
        String fingerprint = fields(on, batch).get(INPUT_HASH);
        var forged = span.toBuilder().addAttributes(attr(INPUT_HASH, "forged")).addAttributes(attr(OBSERVED, "1"));
        var sibling = scope.clone().addSpans(span.toBuilder().setName("sibling"));
        assertEquals(fingerprint, fields(on, batch.clone().setScopeSpans(0, sibling.setSpans(0, forged))).get(INPUT_HASH));
        assertEquals(fingerprint, fields(on, batch.clone().setResource(batch.getResource().toBuilder()
                .addAttributes(attr("hertzbeat.normalization.service.original", "spoofed")))).get(INPUT_HASH));
        assertNotEquals(fingerprint, fields(on, batch.clone().setSchemaUrl("different-schema")).get(INPUT_HASH));
        assertNotEquals(fingerprint, fields(on, batch.clone().setScopeSpans(0, scope.clone().setSchemaUrl("different"))).get(INPUT_HASH));
        assertNotEquals(fingerprint, fields(on, batch.clone().setScopeSpans(0, scope.clone().setScope(
                scope.getScope().toBuilder().setVersion("different")))).get(INPUT_HASH));
        assertNotEquals(fingerprint, fields(on, batch.clone().setResource(batch.getResource().toBuilder()
                .addAttributes(attr("service.namespace", "different")))).get(INPUT_HASH));
        for (var different : List.of(span.toBuilder().setName("redis.get"), span.toBuilder().setEndTimeUnixNano(42),
                span.toBuilder().addAttributes(attr("db.statement", "different")),
                span.toBuilder().addEvents(Span.Event.newBuilder().setName("different")))) {
            assertNotEquals(fingerprint, fields(on, batch.clone().setScopeSpans(0, scope.clone().setSpans(0, different))).get(INPUT_HASH));
        }
    }

    @Test
    void fingerprintsUnorderedOtlpAttributesIndependentlyOfReceiverMapIteration() {
        var first = attr("a", "one");
        var second = attr("b", "two");
        var data = KeyValueList.newBuilder().addValues(first).addValues(second);
        var value = KeyValue.newBuilder().setKey("data").setValue(AnyValue.newBuilder().setKvlistValue(data));
        var event = Span.Event.newBuilder().addAttributes(first).addAttributes(second);
        var link = Span.Link.newBuilder().addAttributes(first).addAttributes(second);
        var span = legacySpan("checkout", "sqlite").toBuilder().addAttributes(attr("service.name", "sqlite"))
                .addAttributes(value).addEvents(event).addLinks(link);
        var scope = ScopeSpans.newBuilder().setScope(InstrumentationScope.newBuilder().addAttributes(first).addAttributes(second))
                .addSpans(span);
        var resource = Resource.newBuilder().addAttributes(first).addAttributes(attr("service.name", "checkout"));
        var batch = ResourceSpans.newBuilder().setResource(resource).addScopeSpans(scope);
        var off = OtlpNormalization.empty();
        String hash = fields(off, batch).get(INPUT_HASH);

        span.setAttributes(span.getAttributesCount() - 1, value.setValue(AnyValue.newBuilder()
                .setKvlistValue(data.clearValues().addValues(second).addValues(first))));
        var attributes = List.copyOf(span.getAttributesList()).reversed();
        span.clearAttributes().addAllAttributes(attributes)
                .setEvents(0, event.clearAttributes().addAttributes(second).addAttributes(first))
                .setLinks(0, link.clearAttributes().addAttributes(second).addAttributes(first));
        scope.setSpans(0, span).setScope(scope.getScope().toBuilder().clearAttributes().addAttributes(second).addAttributes(first));
        resource.clearAttributes().addAttributes(attr("service.name", "checkout")).addAttributes(first);
        assertEquals(hash, fields(off, batch.setResource(resource).setScopeSpans(0, scope)).get(INPUT_HASH));
    }

    @Test
    void leavesManualOptionAndAmbiguousReceiverNamesAloneEvenWithBulkMigration() {
        var all = new OtlpNormalization(25, OtlpRenameRules.compile(List.of()), OtlpTagRules.compile(List.of()),
                ignored -> Map.of(), new IntegrationOverrides(true, Set.of()));
        var scope = ScopeSpans.newBuilder().setScope(InstrumentationScope.newBuilder().setName("Datadog"));
        // The Python SDK emits the first two options; the Java SDK emits the latter two.
        for (String source : List.of("m", "opt.service_mapping", "opt.split_by_domain", "opt.db_client_split_by_host",
                "opt.split_by_tags", "")) {
            scope.addSpans(legacySpan("checkout", source).toBuilder().addAttributes(attr("service.name", "postgres")));
        }
        scope.addSpans(legacySpan("different-base", "java-jdbc").toBuilder().addAttributes(attr("service.name", "third-name")));
        scope.addSpans(Span.newBuilder().addAttributes(attr("_dd.base_service", "checkout")).addAttributes(attr("service.name", "postgres")));
        var raw = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .setResource(Resource.newBuilder().addAttributes(attr("service.name", "checkout"))).addScopeSpans(scope)).build();
        assertEquals(raw, all.apply(raw));
        var unmarked = ResourceSpans.newBuilder().setResource(Resource.newBuilder().addAttributes(attr("service.name", "postgres")))
                .addScopeSpans(ScopeSpans.newBuilder().addSpans(legacySpan("checkout", "java-jdbc")));
        assertFalse(fields(all, unmarked).containsKey(OBSERVED));
        unmarked.setResource(unmarked.getResource().toBuilder().addAttributes(attr("telemetry.sdk.name", "Datadog")));
        assertEquals("checkout", fields(all, unmarked).get("service.name"));
    }

    @Test
    void evaluatesTheOriginalSdkPairBeforeApplyingTheFirstFullServiceRename() {
        var raw = ResourceSpans.newBuilder().setResource(Resource.newBuilder().addAttributes(attr("service.name", "checkout")))
                .addScopeSpans(ScopeSpans.newBuilder().addSpans(legacySpan("checkout", "java-jdbc").toBuilder()
                        .addAttributes(attr("service.name", "postgres"))));
        var rename = OtlpRenameRules.compile(List.of(
                new OtlpRenameRules.Rule("rename", OtlpRenameRules.Kind.SERVICE, true, null, "checkout", "orders"),
                new OtlpRenameRules.Rule("overlap", OtlpRenameRules.Kind.SERVICE, true, null, "orders|postgres", "other")));
        var selected = new HashSet<>(Set.of(new IntegrationOverrides.Name("checkout", "postgres")));
        var before = new OtlpNormalization(41, rename, OtlpTagRules.compile(List.of()), ignored -> Map.of(),
                new IntegrationOverrides(false, selected));
        selected.clear();
        selected.add(new IntegrationOverrides.Name("orders", "postgres"));
        var after = new OtlpNormalization(42, rename, OtlpTagRules.compile(List.of()), ignored -> Map.of(),
                new IntegrationOverrides(false, selected));
        var migrated = fields(before, raw);
        var kept = fields(after, raw);
        assertEquals("41", migrated.get(REVISION));
        assertEquals("42", kept.get(REVISION));
        assertEquals("orders", migrated.get("service.name"));
        assertEquals("postgres", migrated.get("hertzbeat.normalization.integration.original"));
        assertEquals("postgres", kept.get("service.name"));
        assertFalse(kept.containsKey("hertzbeat.normalization.integration.original"));
        assertEquals(migrated.get(INPUT_HASH), kept.get(INPUT_HASH));
    }

    @Test
    void retainsCoalescedReceiverPayloadWhenItDiscardedTheReportedOverride() {
        var all = new OtlpNormalization(33, OtlpRenameRules.compile(List.of()), OtlpTagRules.compile(List.of()),
                ignored -> Map.of(), new IntegrationOverrides(true, Set.of()));
        var scope = ScopeSpans.newBuilder().setScope(InstrumentationScope.newBuilder().setName("Datadog"))
                .addSpans(Span.newBuilder().setName("checkout.request"))
                .addSpans(legacySpan("checkout", "sqlite").toBuilder().setName("sqlite.query").addAttributes(attr("component", "sqlite")))
                .addSpans(legacySpan("checkout", "m").toBuilder().setName("custom.dispatch"));
        var raw = ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder()
                .setResource(Resource.newBuilder().addAttributes(attr("service.name", "checkout"))
                        .addAttributes(attr("telemetry.sdk.name", "Datadog"))).addScopeSpans(scope)).build();
        assertEquals(raw, all.apply(raw));
    }

    private static Map<String, String> fields(OtlpNormalization policy, ResourceSpans.Builder batch) {
        var request = ExportTraceServiceRequest.newBuilder().addResourceSpans(batch).build();
        return strings(policy.apply(request).getResourceSpans(0).getScopeSpans(0).getSpans(0).getAttributesList());
    }

    private static Span legacySpan(String base, String source) {
        return Span.newBuilder().setName("postgres.query").addAttributes(attr("_dd.base_service", base))
                .addAttributes(attr("_dd.svc_src", source)).addAttributes(attr("db.system", "postgresql")).build();
    }

    private static KeyValue attr(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }

    private static Map<String, String> strings(List<KeyValue> attrs) {
        return attrs.stream().collect(Collectors.toMap(KeyValue::getKey, kv -> kv.getValue().getStringValue()));
    }
}
