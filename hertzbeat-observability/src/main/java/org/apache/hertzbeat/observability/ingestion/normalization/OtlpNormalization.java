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
import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.DEPLOYMENT_ENVIRONMENT_NAME;
import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.SERVICE_NAME;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_INTEGRATION_ORIGINAL;
import static org.apache.hertzbeat.warehouse.constants.WarehouseConstants.APM_NORMALIZED_RESOURCE;

import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.metrics.v1.Metric;
import io.opentelemetry.proto.metrics.v1.ResourceMetrics;
import io.opentelemetry.proto.logs.v1.ResourceLogs;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.trace.v1.Span;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpTagRules.Signal;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpTagRules.Service;
import org.apache.hertzbeat.observability.ingestion.redaction.OtlpIngestionRedactionService;
import org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes;

/** One immutable version of workspace rules for an entire OTLP export or preview. */
public final class OtlpNormalization {

    private static final String PREFIX = "hertzbeat.normalization.";
    static final String REVISION = PREFIX + "revision";
    private static final String TAG_RULE = PREFIX + "tag_rule.";
    private static final String TAG_SOURCE = PREFIX + "tag_source.";
    private static final Pattern PROMETHEUS_LABEL_SEPARATOR = Pattern.compile("[^a-zA-Z0-9_]");
    private static final String LEGACY_ENVIRONMENT = "deployment.environment";
    static final Set<String> ENTITY_HINTS = Set.of(
            OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_ID,
            OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_TYPE,
            OtlpResourceSemanticAttributes.HERTZBEAT_ENTITY_NAME);
    private static final OtlpNormalization EMPTY = new OtlpNormalization(0, OtlpRenameRules.compile(List.of()));
    static final OtlpIngestionRedactionService REDACTION = new OtlpIngestionRedactionService();
    private final long revision;
    private final OtlpRenameRules rules;
    private final OtlpTagRules tags;
    private final OtlpTagRules.Catalog catalog;
    private final IntegrationOverrides overrides;

    public OtlpNormalization(long revision, OtlpRenameRules rules) {
        this(revision, rules, OtlpTagRules.compile(List.of()), ignored -> Map.of());
    }

    public OtlpNormalization(long revision, OtlpRenameRules rules, OtlpTagRules tags, OtlpTagRules.Catalog catalog) {
        this(revision, rules, tags, catalog, IntegrationOverrides.NONE);
    }

    public OtlpNormalization(long revision, OtlpRenameRules rules, OtlpTagRules tags, OtlpTagRules.Catalog catalog,
                             IntegrationOverrides overrides) {
        this.overrides = overrides;
        this.revision = revision;
        this.rules = rules;
        this.tags = tags;
        this.catalog = catalog;
    }

    /** Reads the rules for the workspace already authorized by the intake boundary. */
    @FunctionalInterface
    public interface Source {
        OtlpNormalization snapshot(String workspaceId);
    }

    /** An attributable change to an observed value. */
    public record Change(Kind field, String before, String after, String ruleId) {
    }

    public static OtlpNormalization empty() {
        return EMPTY;
    }

    public List<Change> preview(Map<String, String> attributes, String resourceName) {
        var reported = reported(attributes);
        var changes = new ArrayList<Change>();
        change(RESOURCE, REDACTION.redactText(resourceName), reported).ifPresent(changes::add);
        changes.addAll(identityChanges(reported));
        return List.copyOf(changes);
    }

    /** Reported attributes and signal for one read-only enrichment sample. */
    public record TagInput(Map<String, String> reported, Signal signal) {
    }

    public List<List<OtlpTagRules.Change>> previewTags(List<TagInput> inputs) {
        var plans = inputs.stream().map(input -> {
            Set<String> present = input.reported().entrySet().stream().filter(entry -> StringUtils.isNotBlank(entry.getValue()))
                    .map(Map.Entry::getKey).collect(Collectors.toSet());
            return plan(input.reported(), input.signal(), present);
        }).toList();
        var metadata = catalog(plans);
        return plans.stream().map(plan -> enrich(plan, metadata).added()).toList();
    }

    /** Recovers the reported identity when a stored sample already carries intake provenance. */
    public static Map<String, String> reportedEvidence(Map<String, String> attributes) {
        var restored = new LinkedHashMap<>(attributes);
        String service = restored.get(PREFIX + "service.original");
        if (service != null) {
            restored.put(SERVICE_NAME, service);
        }
        String environment = restored.get(PREFIX + "environment.original");
        if (environment != null) {
            restored.put(DEPLOYMENT_ENVIRONMENT_NAME, environment);
            if (restored.containsKey(LEGACY_ENVIRONMENT)) {
                restored.put(LEGACY_ENVIRONMENT, environment);
            }
        }
        attributes.keySet().stream().filter(key -> key.startsWith(TAG_RULE))
                .forEach(key -> restored.remove(key.substring(TAG_RULE.length())));
        return reported(restored);
    }

    public ExportMetricsServiceRequest apply(ExportMetricsServiceRequest request) {
        if (request == null || request.getResourceMetricsCount() == 0) {
            return request;
        }
        var resources = normalizeResources(request.getResourceMetricsList().stream().map(ResourceMetrics::getResource).toList(), Signal.METRICS);
        var output = request.toBuilder();
        output.getResourceMetricsBuilderList().forEach(batch -> {
            var resource = batch.getResource();
            var normalized = resources.get(resource);
            if (normalized.resource() != resource) {
                batch.setResource(normalized.resource());
            }
            if (!normalized.tags().isEmpty()) {
                batch.getScopeMetricsBuilderList().forEach(scope ->
                        scope.getMetricsBuilderList().forEach(metric -> labelMetric(metric, normalized.tags())));
            }
        });
        return output.build();
    }

    public ExportLogsServiceRequest apply(ExportLogsServiceRequest request) {
        if (request == null || request.getResourceLogsCount() == 0) {
            return request;
        }
        var resources = normalizeResources(request.getResourceLogsList().stream().map(ResourceLogs::getResource).toList(), Signal.LOGS);
        var output = request.toBuilder();
        output.getResourceLogsBuilderList().forEach(batch -> {
            var resource = batch.getResource();
            var normalized = resources.get(resource).resource();
            if (normalized != resource) {
                batch.setResource(normalized);
            }
            for (var scope : batch.getScopeLogsBuilderList()) {
                for (var record : scope.getLogRecordsBuilderList()) {
                    var attributes = record.getAttributesList();
                    if (attributes.stream().anyMatch(OtlpNormalization::reserved)) {
                        var clean = attributes.stream().filter(value -> !reserved(value)).toList();
                        record.clearAttributes().addAllAttributes(clean);
                    }
                }
            }
        });
        return output.build();
    }

    public ExportTraceServiceRequest apply(ExportTraceServiceRequest request) {
        if (request == null || request.getResourceSpansCount() == 0) {
            return request;
        }
        var prepared = new IntegrationOverrideSpans(overrides, revision).prepare(request);
        if (rules.isEmpty() && tags.isEmpty() && prepared.getResourceSpansList().stream()
                .noneMatch(batch -> batch.getResource().getAttributesList().stream().anyMatch(OtlpNormalization::reserved))) {
            return prepared;
        }
        var resources = normalizeResources(prepared.getResourceSpansList().stream().map(ResourceSpans::getResource).toList(), Signal.TRACES);
        var output = prepared.toBuilder();
        for (var batch : output.getResourceSpansBuilderList()) {
            var resource = batch.getResource();
            var normalized = resources.get(resource);
            if (rules.hasRules(RESOURCE) || rules.hasRules(SERVICE)) {
                String effective = IntegrationOverrides.string(normalized.resource().getAttributesList(), SERVICE_NAME);
                for (var scope : batch.getScopeSpansBuilderList()) {
                    for (var span : scope.getSpansBuilderList()) {
                        normalizeSpan(span, normalized.reported(), effective);
                    }
                }
            }
            if (normalized.resource() != resource) {
                batch.setResource(normalized.resource());
            }
        }
        return output.build();
    }

    private static void labelMetric(Metric.Builder metric, List<KeyValue> tags) {
        switch (metric.getDataCase()) {
            case GAUGE -> metric.getGaugeBuilder().getDataPointsBuilderList().forEach(point ->
                    point.addAllAttributes(missingLabels(point.getAttributesList(), tags)));
            case SUM -> metric.getSumBuilder().getDataPointsBuilderList().forEach(point ->
                    point.addAllAttributes(missingLabels(point.getAttributesList(), tags)));
            case HISTOGRAM -> metric.getHistogramBuilder().getDataPointsBuilderList().forEach(point ->
                    point.addAllAttributes(missingLabels(point.getAttributesList(), tags)));
            case EXPONENTIAL_HISTOGRAM -> metric.getExponentialHistogramBuilder().getDataPointsBuilderList().forEach(point ->
                    point.addAllAttributes(missingLabels(point.getAttributesList(), tags)));
            case SUMMARY -> metric.getSummaryBuilder().getDataPointsBuilderList().forEach(point ->
                    point.addAllAttributes(missingLabels(point.getAttributesList(), tags)));
            default -> { }
        }
    }

    private static List<KeyValue> missingLabels(List<KeyValue> points, List<KeyValue> tags) {
        Set<String> occupied = points.stream().map(point -> PROMETHEUS_LABEL_SEPARATOR.matcher(point.getKey()).replaceAll("_"))
                .collect(Collectors.toSet());
        return tags.stream().filter(tag -> !occupied.contains(tag.getKey().replace('.', '_'))).toList();
    }

    private void normalizeSpan(Span.Builder span, Map<String, String> reported, String effective) {
        // Only the receiver preparation above can mint integration provenance on these spans.
        var attrs = span.getAttributesList();
        if (effective != null && IntegrationOverrides.string(attrs, APM_INTEGRATION_ORIGINAL) != null
                && !effective.equals(IntegrationOverrides.string(attrs, SERVICE_NAME))) {
            IntegrationOverrideSpans.replaceService(span, effective);
        }
        if (rules.hasRules(RESOURCE)) {
            var endpoint = change(RESOURCE, REDACTION.redactText(resourceName(span.getName(), strings(attrs))), reported);
            endpoint.ifPresent(change -> {
                var values = new ArrayList<>(span.getAttributesList());
                values.add(attribute(APM_NORMALIZED_RESOURCE, change.after()));
                addEvidence(values, change);
                if (IntegrationOverrides.string(values, REVISION) == null) {
                    values.add(attribute(REVISION, Long.toString(revision)));
                }
                span.clearAttributes().addAllAttributes(values);
            });
        }
    }

    private record NormalizedResource(Resource resource, Map<String, String> reported, List<KeyValue> tags) {
    }

    private record ResourcePlan(Map<String, String> reported, Map<String, String> effective, List<Change> changes,
                                Set<String> present, Signal signal) {
    }

    private Map<Resource, NormalizedResource> normalizeResources(List<Resource> sources, Signal signal) {
        var plans = new LinkedHashMap<Resource, ResourcePlan>();
        for (var resource : sources) {
            plans.computeIfAbsent(resource, input -> plan(reported(input), signal,
                    tags.isEmpty() ? Set.of() : present(input.getAttributesList())));
        }
        var metadata = catalog(plans.values());
        var normalized = new LinkedHashMap<Resource, NormalizedResource>();
        plans.forEach((resource, plan) -> normalized.put(resource, normalizeResource(resource, plan, enrich(plan, metadata))));
        return normalized;
    }

    private ResourcePlan plan(Map<String, String> reported, Signal signal, Set<String> present) {
        var changes = identityChanges(reported);
        return new ResourcePlan(reported, effective(reported, changes), changes, present, signal);
    }

    private Map<Service, Map<String, String>> catalog(Iterable<ResourcePlan> plans) {
        Set<Service> services = new java.util.LinkedHashSet<>();
        for (var plan : plans) {
            if (tags.needsCatalog(plan.effective(), plan.present(), plan.signal())) {
                services.add(Service.from(plan.effective()));
            }
        }
        return services.isEmpty() ? Map.of() : catalog.attributes(services);
    }

    private OtlpTagRules.Evaluation enrich(ResourcePlan plan, Map<Service, Map<String, String>> metadata) {
        return tags.evaluate(plan.effective(), plan.present(), plan.signal(),
                metadata.getOrDefault(Service.from(plan.effective()), Map.of()));
    }

    private NormalizedResource normalizeResource(Resource resource, ResourcePlan plan, OtlpTagRules.Evaluation enrichment) {
        var changes = plan.changes();
        var input = resource.getAttributesList();
        Signal signal = plan.signal();
        var additions = enrichment.added();
        var metricTags = enrichment.labels().entrySet().stream().map(entry -> attribute(entry.getKey(), entry.getValue())).toList();
        if (changes.isEmpty() && additions.isEmpty() && input.stream().noneMatch(OtlpNormalization::reserved)) {
            return new NormalizedResource(resource, plan.reported(), metricTags);
        }
        boolean evidence = signal != Signal.METRICS;
        var attrs = new ArrayList<>(input.stream()
                .filter(key -> !reserved(key) && (changes.isEmpty() || !ENTITY_HINTS.contains(key.getKey())))
                .toList());
        for (var change : changes) {
            String key = change.field() == SERVICE ? SERVICE_NAME : DEPLOYMENT_ENVIRONMENT_NAME;
            attrs.removeIf(attribute -> key.equals(attribute.getKey()));
            attrs.add(attribute(key, change.after()));
            if (change.field() == ENVIRONMENT && attrs.removeIf(attribute -> LEGACY_ENVIRONMENT.equals(attribute.getKey()))) {
                attrs.add(attribute(LEGACY_ENVIRONMENT, change.after()));
            }
            if (evidence) {
                addEvidence(attrs, change);
            }
        }
        for (var tag : additions) {
            attrs.removeIf(value -> tag.key().equals(value.getKey()));
            var attribute = attribute(tag.key(), tag.value());
            attrs.add(attribute);
            if (evidence) {
                attrs.add(attribute(TAG_RULE + tag.key(), tag.ruleId()));
                attrs.add(attribute(TAG_SOURCE + tag.key(), tag.source().name().toLowerCase(Locale.ROOT)));
            }
        }
        if (evidence && (!changes.isEmpty() || !additions.isEmpty())) {
            attrs.add(attribute(REVISION, Long.toString(revision)));
        }
        return new NormalizedResource(resource.toBuilder().clearAttributes().addAllAttributes(attrs).build(), plan.reported(), metricTags);
    }

    private static Set<String> present(List<KeyValue> attrs) {
        return attrs.stream().filter(attribute -> attribute.hasValue()
                && (!attribute.getValue().hasStringValue() || StringUtils.isNotBlank(attribute.getValue().getStringValue())))
                .map(KeyValue::getKey).collect(Collectors.toSet());
    }

    private static Map<String, String> effective(Map<String, String> reported, List<Change> changes) {
        var effective = new LinkedHashMap<>(reported);
        for (var change : changes) {
            if (change.field() == SERVICE) {
                effective.put(SERVICE_NAME, change.after());
            } else {
                effective.put(DEPLOYMENT_ENVIRONMENT_NAME, change.after());
                if (effective.containsKey(LEGACY_ENVIRONMENT)) {
                    effective.put(LEGACY_ENVIRONMENT, change.after());
                }
            }
        }
        return effective;
    }

    private List<Change> identityChanges(Map<String, String> reported) {
        if (!rules.hasRules(SERVICE) && !rules.hasRules(ENVIRONMENT)) {
            return List.of();
        }
        var service = change(SERVICE, reported.get(SERVICE_NAME), reported);
        var effective = new LinkedHashMap<>(reported);
        service.ifPresent(change -> effective.put(SERVICE_NAME, change.after()));
        var environment = change(ENVIRONMENT, reported.get(DEPLOYMENT_ENVIRONMENT_NAME), effective);
        var changes = new ArrayList<Change>(2);
        service.ifPresent(changes::add);
        environment.ifPresent(changes::add);
        return changes;
    }

    private Optional<Change> change(Kind kind, String before, Map<String, String> scope) {
        return rules.rewrite(kind, before, scope)
                .map(rewrite -> new Change(kind, before, rewrite.value(), rewrite.ruleId()));
    }

    private Map<String, String> reported(Resource resource) {
        return rules.isEmpty() && tags.isEmpty() ? Map.of() : reported(strings(resource.getAttributesList()));
    }

    private static Map<String, String> reported(Map<String, String> attributes) {
        var clean = REDACTION.redactStringMap(attributes);
        if (clean.isEmpty()) {
            return clean;
        }
        clean.keySet().removeIf(key -> key.startsWith(PREFIX)
                || OtlpResourceSemanticAttributes.HERTZBEAT_CONTEXT_KEYS.contains(key)
                || OtlpResourceSemanticAttributes.HERTZBEAT_WORKSPACE_ID_KEYS.contains(key)
                || OtlpResourceSemanticAttributes.HERTZBEAT_COLLECTOR_ID_KEYS.contains(key));
        if (StringUtils.isBlank(clean.get(DEPLOYMENT_ENVIRONMENT_NAME))) {
            String legacyEnvironment = clean.get(LEGACY_ENVIRONMENT);
            if (StringUtils.isNotBlank(legacyEnvironment)) {
                clean.put(DEPLOYMENT_ENVIRONMENT_NAME, legacyEnvironment);
            }
        }
        return clean;
    }

    private static Map<String, String> strings(List<KeyValue> attributes) {
        var result = new LinkedHashMap<String, String>();
        for (var attribute : attributes) {
            if (attribute.getValue().hasStringValue() && StringUtils.isNotEmpty(attribute.getValue().getStringValue())) {
                result.putIfAbsent(attribute.getKey(), attribute.getValue().getStringValue());
            }
        }
        return result;
    }

    private static String resourceName(String spanName, Map<String, String> attributes) {
        String database = attributes.get("db.query.summary");
        if (database != null) {
            return database;
        }
        String route = attributes.get("http.route");
        if (route == null) {
            return spanName;
        }
        String method = StringUtils.defaultString(attributes.get("http.request.method"), attributes.get("http.method"));
        return StringUtils.isEmpty(method) ? route : method + " " + route;
    }

    private static void addEvidence(List<KeyValue> attributes, Change change) {
        String field = PREFIX + change.field().name().toLowerCase(Locale.ROOT);
        attributes.add(attribute(field + ".original", change.before()));
        attributes.add(attribute(field + ".rule_id", change.ruleId()));
    }

    static boolean reserved(KeyValue attribute) {
        return attribute.getKey().startsWith(PREFIX);
    }

    static KeyValue attribute(String key, String value) {
        return KeyValue.newBuilder().setKey(key).setValue(AnyValue.newBuilder().setStringValue(value)).build();
    }
}
