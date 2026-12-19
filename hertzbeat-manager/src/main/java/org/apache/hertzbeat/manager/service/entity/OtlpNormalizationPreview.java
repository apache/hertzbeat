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


package org.apache.hertzbeat.manager.service.entity;

import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.DEPLOYMENT_ENVIRONMENT_NAME;
import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.SERVICE_NAME;
import static org.apache.hertzbeat.observability.ingestion.semantic.OtlpResourceSemanticAttributes.SERVICE_NAMESPACE;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.manager.service.entity.OtlpNormalizationPolicyStore.Policy;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpNormalization;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpNormalization.Change;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpRenameRules.Kind;
import org.apache.hertzbeat.observability.ingestion.normalization.OtlpTagRules;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.NormalizationSample;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.server.ResponseStatusException;

/** Previews a draft against recent stored samples without changing ingress or telemetry history. */
@Service
@RequiredArgsConstructor
public class OtlpNormalizationPreview {

    private static final int LIMIT = 100;
    private final ObjectProvider<GreptimeServiceObservationRepository> observations;
    private final ObservabilityQueryAdmissionService admission;
    private final OtlpNormalizationPolicyStore policyStore;

    /** Time window and optional service filter for read-only evaluation. */
    public record Request(long start, long end, String search, String environment, Policy policy) {
    }

    /** Identity and optional operation resource observed in a preview sample. */
    public record Endpoint(String service, String namespace, String environment, String resource) {
    }

    /** One distinct input and its proposed changes, with supporting signals. */
    public record Impact(Endpoint input, Endpoint output, List<Change> changes, List<OtlpTagRules.Change> tags, List<String> signals) {
    }

    /** Distinct service identities and invoked resources within the sample. */
    public record Counts(long services, long resources) {
    }

    /** Scope-limited preview with a flag for omitted observations. */
    public record Result(List<Impact> rows, Counts before, Counts after, boolean truncated) {
    }

    private record Mapping(Endpoint input, Endpoint output, List<Change> changes, List<OtlpTagRules.Change> tags) {
    }

    public Result preview(String workspace, Request request) {
        if (request.start() < 0 || request.end() <= request.start()
                || request.end() - request.start() > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS
                || request.search() != null && request.search().length() > 128
                || request.environment() != null && request.environment().length() > 128) {
            throw new IllegalArgumentException("otlp_rename_preview_scope");
        }
        var policy = policyStore.preview(workspace, request.policy());
        var repository = observations.getIfAvailable();
        if (repository == null) {
            throw unavailable();
        }
        var scope = new Scope(workspace, request.start(), request.end(),
                StringUtils.hasText(request.search()) ? request.search().strip() : null, request.environment(), null, null);
        return admission.execute("topology", () -> preview(repository, scope, policy));
    }

    private Result preview(GreptimeServiceObservationRepository repository, Scope scope, OtlpNormalization policy) {
        var grouped = new LinkedHashMap<Mapping, Set<String>>();
        GreptimeServiceObservationRepository.NormalizationSamples samples;
        List<GreptimeServiceObservationRepository.Row> inventory;
        try {
            samples = repository.normalizationSamples(scope, LIMIT);
            inventory = repository.find(scope, LIMIT + 1);
        } catch (RuntimeException unavailable) {
            throw unavailable();
        }
        var combined = new ArrayList<>(samples.rows());
        for (var service : inventory.stream().limit(LIMIT).filter(row -> row.signals().contains("metrics")).toList()) {
            var attributes = new LinkedHashMap<String, String>();
            attributes.put(SERVICE_NAME, service.name());
            if (service.namespace() != null) {
                attributes.put(SERVICE_NAMESPACE, service.namespace());
            }
            if (service.environment() != null) {
                attributes.put(DEPLOYMENT_ENVIRONMENT_NAME, service.environment());
            }
            combined.add(new NormalizationSample("metrics", attributes, null));
        }
        var inputs = combined.stream().map(sample -> new OtlpNormalization.TagInput(
                OtlpNormalization.reportedEvidence(sample.attributes()), OtlpTagRules.Signal.valueOf(sample.signal().toUpperCase(Locale.ROOT))))
                .toList();
        List<List<OtlpTagRules.Change>> tagChanges;
        try {
            // The metric inventory has identity labels, so it cannot attest which source tags were present.
            tagChanges = policy.previewTags(inputs.subList(0, samples.rows().size()));
        } catch (RuntimeException unavailable) {
            throw unavailable();
        }
        for (int index = 0; index < combined.size(); index++) {
            var sample = combined.get(index);
            List<OtlpTagRules.Change> preview = index < tagChanges.size() ? tagChanges.get(index) : List.of();
            record(grouped, policy, inputs.get(index).reported(), sample.resource(), sample.signal(), preview);
        }
        var impacts = grouped.entrySet().stream()
                .map(entry -> new Impact(entry.getKey().input(), entry.getKey().output(),
                        entry.getKey().changes(), entry.getKey().tags(), List.copyOf(entry.getValue())))
                .toList();
        return new Result(impacts, counts(impacts.stream().map(Impact::input).toList()),
                counts(impacts.stream().map(Impact::output).toList()), samples.truncated() || inventory.size() > LIMIT);
    }

    private static void record(Map<Mapping, Set<String>> grouped, OtlpNormalization policy,
                               Map<String, String> attrs, String resource, String signal, List<OtlpTagRules.Change> tags) {
        var endpoint = new Endpoint(attrs.get(SERVICE_NAME), attrs.get(SERVICE_NAMESPACE),
                attrs.get(DEPLOYMENT_ENVIRONMENT_NAME), resource);
        var changes = policy.preview(attrs, resource);
        var output = new Endpoint(after(changes, Kind.SERVICE, endpoint.service()), endpoint.namespace(),
                after(changes, Kind.ENVIRONMENT, endpoint.environment()), after(changes, Kind.RESOURCE, endpoint.resource()));
        grouped.computeIfAbsent(new Mapping(endpoint, output, changes, tags), unused -> new LinkedHashSet<>()).add(signal);
    }

    private static String after(List<Change> changes, Kind field, String original) {
        return changes.stream().filter(change -> change.field() == field).map(Change::after).findFirst().orElse(original);
    }

    private static Counts counts(List<Endpoint> endpoints) {
        long services = endpoints.stream().map(endpoint -> new Endpoint(
                endpoint.service(), endpoint.namespace(), endpoint.environment(), null)).distinct().count();
        long resources = endpoints.stream().filter(endpoint -> endpoint.resource() != null).distinct().count();
        return new Counts(services, resources);
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "otlp_rename_preview_unavailable");
    }
}
