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

package org.apache.hertzbeat.observability.status;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.manager.pojo.dto.StatusPageComponentInfo;
import org.apache.hertzbeat.manager.pojo.dto.StatusPageIncidentContentInfo;
import org.apache.hertzbeat.manager.pojo.dto.StatusPageIncidentInfo;
import org.apache.hertzbeat.manager.pojo.dto.StatusPageOrgInfo;
import org.apache.hertzbeat.manager.service.StatusPageService;
import org.apache.hertzbeat.observability.fixture.GreptimeE2eSupport;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/** Public status responses are projected after loading real components and incident associations. */
@SpringBootTest(
        classes = org.apache.hertzbeat.startup.HertzBeatApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "hertzbeat.otlp.grpc.enabled=false",
                "otel.sdk.disabled=true",
                "scheduler.server.enabled=false",
                "spring.datasource.url=jdbc:h2:mem:hertzbeat-status-page-e2e;MODE=MYSQL;DB_CLOSE_DELAY=-1",
                "warehouse.store.duckdb.enabled=false"
        })
class StatusPagePublicApiE2eTest extends GreptimeE2eSupport {

    @LocalServerPort
    private int port;

    @Autowired
    private StatusPageService statusPages;

    @Test
    void anonymousResponsesKeepPublicDetailsAndProjectNestedComponents() throws Exception {
        StatusPageOrgInfo org = new StatusPageOrgInfo();
        org.setName("Example status");
        org.setDescription("Public availability");
        org.setHome("https://example.invalid");
        org.setLogo("https://example.invalid/logo.svg");
        Long orgId = statusPages.saveStatusPageOrg(org).getId();
        StatusPageComponentInfo component = new StatusPageComponentInfo();
        component.setOrgId(orgId);
        component.setName("Example API");
        component.setMethod(CommonConstants.STATUS_PAGE_CALCULATE_METHOD_MANUAL);
        component.setLabels(Map.of("team", "status-test"));
        statusPages.newStatusPageComponent(component);
        StatusPageIncidentContentInfo update = new StatusPageIncidentContentInfo();
        update.setMessage("Investigating API latency");
        update.setTimestamp(System.currentTimeMillis());
        StatusPageIncidentInfo incident = new StatusPageIncidentInfo();
        incident.setOrgId(orgId);
        incident.setName("Latency");
        incident.setComponents(List.of(component));
        incident.setContents(List.of(update));
        statusPages.newStatusPageIncident(incident);

        try (HttpClient client = HttpClient.newHttpClient()) {
            assertThat(read(client, "org").path("name").asText()).isEqualTo(org.getName());
            JsonNode list = read(client, "component?days=1");
            JsonNode detail = read(client, "component/" + component.getId() + "?days=1");
            assertThat(list.at("/0/info/name").asText()).isEqualTo(component.getName());
            assertThat(detail.at("/info/id").asLong()).isEqualTo(component.getId());
            assertThat(detail.path("history").isArray()).isTrue();
            JsonNode page = read(client, "incident?pageIndex=0&pageSize=1");
            assertThat(page.path("totalElements").asLong()).isEqualTo(1);
            assertThat(page.at("/content/0/components/0/name").asText()).isEqualTo(component.getName());
            assertThat(page.at("/content/0/contents/0/message").asText()).isEqualTo(update.getMessage());
        }
        assertThat(statusPages.queryStatusPageComponent(component.getId()).getLabels()).isEqualTo(component.getLabels());
    }

    private JsonNode read(HttpClient client, String path) throws Exception {
        URI uri = URI.create("http://127.0.0.1:" + port + "/api/status/page/public/" + path);
        HttpRequest request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(20)).GET().build();
        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as(path).isEqualTo(200);
        JsonNode json = new ObjectMapper().readTree(response.body());
        assertThat(json.path("code").asInt(-1)).as(path).isZero();
        for (String field : List.of("creator", "modifier", "labels")) {
            assertThat(json.findValues(field)).as("%s on %s", field, path).isEmpty();
        }
        return json.path("data");
    }
}
