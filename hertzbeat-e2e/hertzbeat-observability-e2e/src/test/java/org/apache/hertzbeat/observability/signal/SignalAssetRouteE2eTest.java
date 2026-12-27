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

package org.apache.hertzbeat.observability.signal;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.observability.fixture.GreptimeE2eSupport;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/** Exercise query assets through the authenticated APIs and read back the stored routes. */
@SpringBootTest(
        classes = org.apache.hertzbeat.startup.HertzBeatApplication.class,
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "hertzbeat.otlp.grpc.enabled=false",
                "otel.sdk.disabled=true",
                "scheduler.server.enabled=false",
                "spring.datasource.url=jdbc:h2:mem:hertzbeat-signal-assets-e2e;MODE=MYSQL;DB_CLOSE_DELAY=-1",
                "warehouse.store.duckdb.enabled=false"
        })
class SignalAssetRouteE2eTest extends GreptimeE2eSupport {

    private static final String SAVED = "/api/signal/saved-view";
    private static final String DRAFT = "/api/signal/dashboard-panel-draft";
    private static final String ROUTE = "/explore?signal=logs&timeRange=last-30m&query=timeout";
    private static final ObjectMapper JSON = new ObjectMapper();

    @LocalServerPort
    private int port;

    @Test
    void savedViewsAndPanelDraftsAcceptTheExplorerRouteForTheMatchingSignalOnly() throws Exception {
        initializeAdministrator();
        try (HttpClient client = HttpClient.newHttpClient()) {
            JsonNode login = send(client, "POST", "/api/account/auth/form", null,
                    Map.of("identifier", "admin", "credential", "hertzbeat", "type", 0), 200);
            String token = login.at("/data/token").asText();
            assertThat(token).isNotBlank();
            String payload = JSON.writeValueAsString(Map.of("version", 1,
                    "query", Map.of("signal", "logs", "timeRange", "last-30m", "query", "timeout")));
            JsonNode saved = send(client, "PUT", SAVED, token,
                    Map.of("signal", "logs", "viewKey", "timeouts", "label", "Timeouts", "route", ROUTE, "payload", payload), 200);
            assertThat(saved.at("/data/route").asText()).isEqualTo(ROUTE);
            assertThat(saved.at("/data/revision").isIntegralNumber()).isTrue();
            JsonNode invalid = send(client, "PUT", SAVED, token, Map.of("signal", "traces", "viewKey", "invalid",
                    "label", "Invalid", "route", "/explore?signal=traces", "payload", payload), 400);
            assertThat(invalid.path("code").asInt()).isNotZero();
            JsonNode views = send(client, "GET", SAVED + "/logs", token, null, 200);
            assertThat(views.at("/data/0/payload").asText()).isEqualTo(payload);
            assertThat(send(client, "DELETE", SAVED + "/logs/timeouts?revision=" + saved.at("/data/revision").longValue(), token, null, 200)
                    .path("code").asInt(-1)).isZero();

            JsonNode draft = send(client, "PUT", DRAFT, token, panel(ROUTE), 200);
            assertThat(draft.at("/data/route").asText()).isEqualTo(ROUTE);
            JsonNode rejected = send(client, "PUT", DRAFT, token, panel("/explore?signal=traces"), 200);
            assertThat(rejected.path("code").asInt()).isEqualTo((int) CommonConstants.PARAM_INVALID_CODE);
            JsonNode drafts = send(client, "GET", DRAFT + "/logs", token, null, 200);
            assertThat(drafts.at("/data/0/route").asText()).isEqualTo(ROUTE);
            assertThat(send(client, "DELETE", DRAFT + "/logs/timeouts", token, null, 200)
                    .path("code").asInt(-1)).isZero();
        }
    }

    private Map<String, String> panel(String route) {
        return Map.of("signal", "logs", "draftKey", "timeouts", "title", "Timeouts", "visualization", "table", "route", route);
    }

    private JsonNode send(HttpClient client, String method, String path, String token, Map<String, ?> data, int status) throws Exception {
        URI uri = URI.create("http://127.0.0.1:" + port + path);
        var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(20));
        if (token != null) {
            request.header("Authorization", "Bearer " + token);
        }
        if (data != null) {
            request.header("Content-Type", "application/json");
        }
        request.method(method, data == null ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(data)));
        var response = client.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(response.statusCode()).as("%s %s", method, path).isEqualTo(status);
        return JSON.readTree(response.body());
    }
}
