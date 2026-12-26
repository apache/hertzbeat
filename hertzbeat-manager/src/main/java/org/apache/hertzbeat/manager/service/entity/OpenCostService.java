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
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Currency;
import java.util.regex.Pattern;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;

/** Reads the configured workspace's service allocations from an optional OpenCost cluster. */
@Service
public class OpenCostService {
    private static final Pattern LABEL = Pattern.compile("[A-Za-z0-9](?:[-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?");
    private static final Pattern CLUSTER = Pattern.compile("[A-Za-z0-9_.-]{1,128}");
    private static final int MAX_RESPONSE_BYTES = 4_194_304;
    static final String SERVICE_LABEL = "app_kubernetes_io_name";
    static final String ENVIRONMENT_LABEL = "deployment_environment_name";

    private final EntityWorkspaceAccessService access;
    private final ObservedServiceCatalog catalog;
    private final String endpoint;
    private final String workspace;
    private final String cluster;
    private final String currency;
    private final RestClient client;

    public OpenCostService(EntityWorkspaceAccessService access, ObservedServiceCatalog catalog,
                           @Value("${hertzbeat.observability.opencost.url:}") String endpoint,
                           @Value("${hertzbeat.observability.opencost.workspace:}") String workspace,
                           @Value("${hertzbeat.observability.opencost.cluster:}") String cluster,
                           @Value("${hertzbeat.observability.opencost.currency:USD}") String currency) {
        this.access = access;
        this.catalog = catalog;
        this.endpoint = endpoint.strip();
        this.workspace = workspace.strip();
        this.cluster = cluster.strip();
        this.currency = currency.strip();
        var requestFactory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build());
        requestFactory.setReadTimeout(Duration.ofSeconds(10));
        client = RestClient.builder().requestFactory(requestFactory).build();
    }

    public boolean configured() {
        return configuredFor(access.currentRequestWorkspaceId());
    }

    public ServiceCostAllocation allocation(long start, long end, String name, String namespace, String environment) {
        Scope scope = catalog.serviceScope(start, end, name, namespace, environment);
        long from = Math.ceilDiv(start, 1_000);
        long to = end / 1_000;
        if (!configuredFor(scope.workspace())) {
            throw new TelemetryStorageUnavailableException();
        }
        if (from >= to || !label(scope.exactName()) || !label(scope.exactNamespace()) || !label(scope.environment())) {
            return ServiceCostAllocation.empty(currency);
        }
        try {
            Currency.getInstance(currency);
            return ServiceCostAllocation.read(query(scope, from, to), scope, cluster, currency, from, to);
        } catch (RuntimeException ignored) {
            throw new TelemetryStorageUnavailableException();
        }
    }

    private boolean configuredFor(String id) {
        return !endpoint.isEmpty() && !workspace.isEmpty() && !cluster.isEmpty() && workspace.equals(id);
    }

    private JsonNode query(Scope scope, long from, long to) {
        return client.get().uri(allocationUri(scope, from, to))
                .exchange((request, response) -> {
                    if (!response.getStatusCode().is2xxSuccessful()) {
                        throw new IllegalArgumentException("Allocation source request failed");
                    }
                    byte[] bytes = response.getBody().readNBytes(MAX_RESPONSE_BYTES + 1);
                    if (bytes.length > MAX_RESPONSE_BYTES) {
                        throw new IllegalArgumentException("Allocation source response is too large");
                    }
                    return JsonUtil.fromJson(new String(bytes, StandardCharsets.UTF_8), JsonNode.class);
                });
    }

    private URI allocationUri(Scope scope, long from, long to) {
        var base = URI.create(endpoint);
        if (!CLUSTER.matcher(cluster).matches() || base.getHost() == null || base.getUserInfo() != null
                || base.getQuery() != null || base.getFragment() != null
                || !("http".equalsIgnoreCase(base.getScheme()) || "https".equalsIgnoreCase(base.getScheme()))) {
            throw new IllegalArgumentException("Invalid OpenCost source");
        }
        String filter = "cluster:\"" + cluster + "\"+namespace:\"" + scope.exactNamespace()
                + "\"+label[" + SERVICE_LABEL + "]:\"" + scope.exactName() + "\"+label[" + ENVIRONMENT_LABEL
                + "]:\"" + scope.environment() + "\"";
        long resolution = Math.max(10, Math.ceilDiv(to - from, 1_200));
        return URI.create(endpoint + (endpoint.endsWith("/") ? "" : "/") + "allocation/compute?window=" + from + "," + to
                + "&includeIdle=false&resolution=" + resolution + "s&filter=" + URLEncoder.encode(filter, StandardCharsets.UTF_8));
    }

    private static boolean label(String value) {
        return value != null && LABEL.matcher(value).matches();
    }
}
