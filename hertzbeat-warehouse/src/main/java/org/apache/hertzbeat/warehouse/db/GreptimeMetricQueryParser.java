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

package org.apache.hertzbeat.warehouse.db;

import java.nio.charset.StandardCharsets;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.store.history.tsdb.greptime.GreptimeProperties;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.JsonNode;

/** Obtains the native syntax tree of a stored PromQL expression without executing it. */
@Component
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
public class GreptimeMetricQueryParser {
    private final GreptimeProperties properties;
    private final RestTemplate http;
    private final GreptimeQueryGuard guard;

    public GreptimeMetricQueryParser(GreptimeProperties properties,
                                     @Qualifier(WarehouseConstants.GREPTIME_QUERY_REST_TEMPLATE) RestTemplate http,
                                     GreptimeQueryGuard guard) {
        this.properties = properties;
        this.http = http;
        this.guard = guard;
    }

    public JsonNode parse(String script) {
        var uri = UriComponentsBuilder.fromUriString(properties.httpEndpoint())
                .path("/v1/prometheus/api/v1/parse_query").queryParam("query", "{query}")
                .encode().buildAndExpand(script).toUri();
        var headers = new HttpHeaders();
        if (StringUtils.hasText(properties.username()) && StringUtils.hasText(properties.password())) {
            headers.setBasicAuth(properties.username(), properties.password(), StandardCharsets.UTF_8);
        }
        var response = guard.execute(() -> http.exchange(uri, HttpMethod.GET, new HttpEntity<>(headers), JsonNode.class).getBody());
        if (response == null || !"success".equals(response.path("status").asString(""))
                || !response.path("data").path("type").isString()) {
            throw new IllegalStateException("Metric query syntax tree unavailable");
        }
        return response.get("data");
    }
}
