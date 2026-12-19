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

import static org.apache.hertzbeat.observability.ingestion.normalization.IntegrationOverrides.string;
import static org.apache.hertzbeat.observability.ingestion.normalization.OtlpNormalization.attribute;
import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.SERVICE_NAME;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_INTEGRATION_INPUT_HASH;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_INTEGRATION_OBSERVED_AT;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_INTEGRATION_ORIGINAL;

import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;

/** Applies receiver-specific naming before ordinary resource normalization and entity resolution. */
final class IntegrationOverrideSpans {

    private static final AtomicLong LAST_OBSERVATION = new AtomicLong();
    private final IntegrationOverrides policy;
    private final long revision;
    private String observedAt;

    IntegrationOverrideSpans(IntegrationOverrides policy, long revision) {
        this.policy = policy;
        this.revision = revision;
    }

    ExportTraceServiceRequest prepare(ExportTraceServiceRequest request) {
        ExportTraceServiceRequest.Builder output = null;
        var batches = request.getResourceSpansList();
        for (int index = 0; index < batches.size(); index++) {
            var batch = batches.get(index);
            boolean needsWork = batch.getScopeSpansList().stream().flatMap(scope -> scope.getSpansList().stream())
                    .anyMatch(span -> span.getAttributesList().stream().anyMatch(IntegrationOverrideSpans::needsEvaluation));
            if (needsWork) {
                if (output == null) {
                    output = request.toBuilder().clearResourceSpans().addAllResourceSpans(batches.subList(0, index));
                }
                prepareBatch(batch, output);
            } else if (output != null) {
                output.addResourceSpans(batch);
            }
        }
        return output == null ? request : output.build();
    }

    private static boolean needsEvaluation(KeyValue attribute) {
        return OtlpNormalization.reserved(attribute) || ("_dd.svc_src".equals(attribute.getKey())
                && IntegrationOverrides.integrationSource(attribute.getValue().getStringValue()));
    }

    private void prepareBatch(ResourceSpans batch, ExportTraceServiceRequest.Builder output) {
        var input = batch.getResource();
        String reported = string(input.getAttributesList(), SERVICE_NAME);
        boolean datadogResource = "Datadog".equals(string(input.getAttributesList(), "telemetry.sdk.name"));
        var groups = new LinkedHashMap<String, ResourceSpans.Builder>();
        for (var scope : batch.getScopeSpansList()) {
            var scopes = new LinkedHashMap<String, ScopeSpans.Builder>();
            if (scope.getSpansCount() == 0) {
                scopes.put(reported, scope.toBuilder());
            }
            IntegrationOverrideFingerprint fingerprint = null;
            boolean datadog = datadogResource || "Datadog".equals(scope.getScope().getName());
            for (var span : scope.getSpansList()) {
                var name = IntegrationOverrides.reportedName(reported, datadog, span.getAttributesList());
                var clean = stripSpanEvidence(span);
                String target = reported;
                if (name != null) {
                    if (fingerprint == null) {
                        fingerprint = new IntegrationOverrideFingerprint(batch, scope);
                    }
                    var stamped = clean.toBuilder()
                            .addAttributes(attribute(APM_INTEGRATION_OBSERVED_AT, observationTime()))
                            .addAttributes(attribute(APM_INTEGRATION_INPUT_HASH, fingerprint.of(clean)))
                            .addAttributes(attribute(OtlpNormalization.REVISION, Long.toString(revision)));
                    if (policy.migrates(name)) {
                        target = name.baseService();
                        stamped.addAttributes(attribute(APM_INTEGRATION_ORIGINAL, OtlpNormalization.REDACTION.redactText(name.overrideService())));
                        replaceService(stamped, target);
                    }
                    clean = stamped.build();
                }
                scopes.computeIfAbsent(target, key -> scope.toBuilder().clearSpans()).addSpans(clean);
            }
            scopes.forEach((target, spans) -> groups.computeIfAbsent(target, key -> resourceGroup(batch, reported, key)).addScopeSpans(spans));
        }
        groups.values().forEach(output::addResourceSpans);
    }

    private static ResourceSpans.Builder resourceGroup(ResourceSpans batch, String reported, String target) {
        var group = batch.toBuilder().clearScopeSpans();
        if (!Objects.equals(reported, target)) {
            var resource = batch.getResource();
            var attrs = resource.getAttributesList().stream().filter(attr -> !SERVICE_NAME.equals(attr.getKey())
                    && !OtlpNormalization.ENTITY_HINTS.contains(attr.getKey())).toList();
            group.setResource(resource.toBuilder().clearAttributes().addAllAttributes(attrs).addAttributes(attribute(SERVICE_NAME, target)));
        }
        return group;
    }

    static void replaceService(Span.Builder span, String service) {
        var retained = span.getAttributesList().stream().filter(attr -> !SERVICE_NAME.equals(attr.getKey())).toList();
        span.clearAttributes().addAllAttributes(retained).addAttributes(attribute(SERVICE_NAME, service));
    }

    private static Span stripSpanEvidence(Span span) {
        var attrs = span.getAttributesList();
        if (attrs.stream().noneMatch(OtlpNormalization::reserved)) {
            return span;
        }
        return span.toBuilder().clearAttributes().addAllAttributes(attrs.stream().filter(attr -> !OtlpNormalization.reserved(attr)).toList()).build();
    }

    private String observationTime() {
        if (observedAt == null) {
            Instant now = Instant.now();
            long nanos = now.getEpochSecond() * 1_000_000_000L + now.getNano();
            observedAt = Long.toString(LAST_OBSERVATION.updateAndGet(last -> Math.max(nanos, last + 1)));
        }
        return observedAt;
    }
}
