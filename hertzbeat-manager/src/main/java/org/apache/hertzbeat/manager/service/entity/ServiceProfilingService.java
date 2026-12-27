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

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;

/** Reads scoped profiles from an optional, tenant-aware Pyroscope instance. */
@Service
public class ServiceProfilingService {
    private static final String PROFILE_LABEL = "__profile_type__";
    private static final String RPC_PREFIX = "querier.v1.QuerierService/";
    private static final int MAX_RESPONSE_BYTES = 2_097_152;
    private static final Pattern TYPE_ID = Pattern.compile("[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+){4}");

    private final ObservedServiceCatalog catalog;
    private final String endpoint;
    private final RestClient client;

    public ServiceProfilingService(ObservedServiceCatalog catalog,
                                   @Value("${hertzbeat.observability.pyroscope-url:}") String endpoint) {
        this.catalog = catalog;
        this.endpoint = endpoint.strip();
        var requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(Duration.ofSeconds(3));
        requestFactory.setReadTimeout(Duration.ofSeconds(8));
        client = RestClient.builder().requestFactory(requestFactory).build();
    }

    /** Provider availability and profile types present for the selected service. */
    public record Inventory(boolean configured, List<ProfileType> types) {
    }

    /** Pyroscope type identity and its native sample semantics. */
    public record ProfileType(String id, String sample, String unit) {
        private static ProfileType of(String id) {
            String[] parts = id.split(":");
            return new ProfileType(id, parts[1], parts[2]);
        }
    }

    public Inventory inventory(long start, long end, String name, String namespace, String environment) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (endpoint.isEmpty()) {
            return new Inventory(false, List.of());
        }
        try {
            return new Inventory(true, scopedTypeIds(scope).stream().filter(ServiceProfilingService::validType).map(ProfileType::of).toList());
        } catch (RuntimeException ignored) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    public ServiceProfileFlameGraph flameGraph(long start, long end, String name, String namespace, String environment, String type) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (!validType(type)) {
            throw new ObservabilityQueryRequestException();
        }
        try {
            return stacks(scope, start, end, type);
        } catch (RuntimeException ignored) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    public ServiceProfileInsights.Result insights(long start, long end, String name, String namespace, String environment) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (endpoint.isEmpty()) {
            return ServiceProfileInsights.unconfigured(start, end);
        }
        try {
            return ServiceProfileInsights.read(start, end, scopedTypeIds(scope), (from, to, type) -> stacks(scope, from, to, type));
        } catch (RuntimeException ignored) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private Set<String> scopedTypeIds(Scope scope) {
        return typeIds(query(scope, "Series", Map.of("start", Long.toString(scope.start()), "end", Long.toString(scope.end() - 1),
                "matchers", List.of(selector(scope)), "labelNames", List.of(PROFILE_LABEL))));
    }

    private ServiceProfileFlameGraph stacks(Scope scope, long start, long end, String type) {
        return ServiceProfileFlameGraph.parse(query(scope, "SelectMergeStacktraces", Map.of(
                "start", Long.toString(start), "end", Long.toString(end - 1), "maxNodes", "240",
                "labelSelector", selector(scope), "profileTypeID", type)));
    }

    public ServiceRetainedProfileSeries retainedSeries(long start, long end, String name, String namespace,
                                                        String environment, String type) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        if (!validType(type) || !ProfileType.of(type).sample().startsWith("inuse_")) {
            throw new ObservabilityQueryRequestException();
        }
        long width = end - start;
        long step = Math.max(1_000, Math.ceilDiv(width, ServiceRetainedProfileSeries.MAX_POINTS));
        long before = start - 1;
        long lastFull = before + width / step * step;
        try {
            var points = new ArrayList<ServiceRetainedProfileSeries.Point>();
            if (lastFull > before) {
                points.addAll(ServiceRetainedProfileSeries.points(
                        retainedQuery(scope, type, before, lastFull, step), before, lastFull));
            }
            if (lastFull < end - 1) {
                long remainder = end - 1 - lastFull;
                if (remainder < 1_000) {
                    retainedEdge(scope, type, lastFull + 1, end).ifPresent(points::add);
                } else {
                    points.addAll(ServiceRetainedProfileSeries.points(
                            retainedQuery(scope, type, lastFull, end - 1, remainder), lastFull, end - 1));
                }
            }
            if (points.size() > ServiceRetainedProfileSeries.MAX_POINTS) {
                throw new IllegalArgumentException("Too many retained profile points");
            }
            return new ServiceRetainedProfileSeries(List.copyOf(points));
        } catch (RuntimeException ignored) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private Optional<ServiceRetainedProfileSeries.Point> retainedEdge(Scope scope, String type, long start, long end) {
        // Query past the partial bucket, then filter the returned millisecond timestamps within the original scope.
        long from = Math.max(0, start - 1_000);
        long to = Math.addExact(end, 1_000);
        return ServiceRetainedProfileSeries.edge(retainedQuery(scope, type, from, to, 1), from, to, start, end);
    }

    private JsonNode retainedQuery(Scope scope, String type, long before, long end, long step) {
        // Pyroscope reads one step behind the requested start.
        return query(scope, "SelectSeries", Map.of(
                "start", Long.toString(before), "end", Long.toString(end), "profileTypeID", type,
                "labelSelector", selector(scope), "step", Math.nextUp(step / 1_000.0),
                "aggregation", "TIME_SERIES_AGGREGATION_TYPE_AVERAGE"));
    }

    private Set<String> typeIds(JsonNode response) {
        JsonNode series = response.path("labelsSet");
        if (series.isMissingNode() && response.isEmpty()) {
            return Set.of();
        }
        if (!series.isArray() || series.size() > 256) {
            throw new IllegalArgumentException("Invalid profile type inventory");
        }
        var values = new TreeSet<String>();
        for (JsonNode row : series) {
            values.add(typeLabel(row.path("labels")));
        }
        return values;
    }

    private String typeLabel(JsonNode labels) {
        if (labels.isArray()) {
            for (JsonNode label : labels) {
                var id = label.path("value");
                if (PROFILE_LABEL.equals(label.path("name").asString("")) && id.isTextual() && !id.asString().isBlank()) {
                    return id.asString();
                }
            }
        }
        throw new IllegalArgumentException("Missing requested profile type label");
    }

    private JsonNode query(Scope scope, String operation, Map<String, ?> body) {
        return client.post().uri(operationUri(operation))
                .contentType(MediaType.APPLICATION_JSON)
                .header("Connect-Protocol-Version", "1")
                .header("X-Scope-OrgID", scope.workspace())
                .body(body)
                .exchange((request, response) -> {
                    if (!response.getStatusCode().is2xxSuccessful()) {
                        throw new IllegalArgumentException("Profile provider request failed");
                    }
                    byte[] bytes = response.getBody().readNBytes(MAX_RESPONSE_BYTES + 1);
                    if (bytes.length > MAX_RESPONSE_BYTES) {
                        throw new IllegalArgumentException("Profile provider response is too large");
                    }
                    JsonNode parsed = JsonUtil.fromJson(new String(bytes, StandardCharsets.UTF_8), JsonNode.class);
                    if (parsed == null || !parsed.isObject()) {
                        throw new IllegalArgumentException("Invalid profile provider response");
                    }
                    return parsed;
                });
    }

    private URI operationUri(String operation) {
        URI base = URI.create(endpoint);
        if (base.getHost() == null || base.getUserInfo() != null || base.getQuery() != null || base.getFragment() != null
                || !("http".equalsIgnoreCase(base.getScheme()) || "https".equalsIgnoreCase(base.getScheme()))) {
            throw new IllegalArgumentException("Invalid profile provider endpoint");
        }
        return URI.create(endpoint + (endpoint.endsWith("/") ? "" : "/") + RPC_PREFIX + operation);
    }

    private static boolean validType(String id) {
        return id != null && id.length() <= 200 && TYPE_ID.matcher(id).matches();
    }

    private String selector(Scope scope) {
        return "{service_name=" + quote(scope.exactName()) + ",service_namespace=" + quote(scope.exactNamespace())
                + ",deployment_environment_name=" + quote(scope.environment()) + "}";
    }

    private String quote(String value) {
        return JsonUtil.toJson(Objects.toString(value, ""));
    }

}
