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

package org.apache.hertzbeat.manager.setup.identity;

import static org.apache.hertzbeat.common.constants.CommonConstants.MONITOR_NOT_EXIST_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.MONITOR_PAUSED_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.PARAM_INVALID_CODE;
import static org.apache.hertzbeat.common.constants.CommonConstants.SUCCESS_CODE;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.usthe.sureness.subject.support.SurenessSubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import jakarta.annotation.Resource;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.common.util.SnowFlakeIdGenerator;
import org.apache.hertzbeat.manager.dao.AuthTokenDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.apache.hertzbeat.manager.dao.ParamDao;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.apache.hertzbeat.manager.service.AccountService;
import org.apache.hertzbeat.startup.AbstractSpringIntegrationTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import tools.jackson.databind.JsonNode;

/** Exercise the real HTTP authentication, workspace interceptor, management controllers and test database. */
class MonitorWorkspaceHttpIntegrationTest extends AbstractSpringIntegrationTest {

    @Resource
    private AccountService accounts;
    @Resource
    private DatabaseAccountRepository identities;
    @Resource
    private AuthTokenDao tokens;
    @Resource
    private MonitorDao monitors;
    @Resource
    private ParamDao params;
    @Resource
    private SignalDashboardDao dashboards;
    @Value("${local.server.port}")
    private int port;
    private final HttpClient http = HttpClient.newHttpClient();
    private final String run = UUID.randomUUID().toString();
    private final long left = SnowFlakeIdGenerator.generateId();
    private final long right = SnowFlakeIdGenerator.generateId();

    @AfterEach
    void cleanFixtures() {
        params.deleteAll(params.findParamsByMonitorId(left));
        params.deleteAll(params.findParamsByMonitorId(right));
        monitors.deleteAllById(List.of(left, right));
        tokens.deleteAll(tokens.findAll().stream().filter(t -> run.equals(t.getCreator())).toList());
        dashboards.findByDashboardKey(run).ifPresent(dashboards::delete);
        identities.findByUsername(run).ifPresent(identities::delete);
        http.close();
    }

    @BeforeEach
    void createTestIdentity() {
        String passwordHash = new IdentityPasswordPolicy().encode(UUID.randomUUID().toString().toCharArray());
        identities.saveAndFlush(DatabaseAccount.ordinary(run, passwordHash, "admin"));
    }

    @Test
    void deniesForeignOrUnownedDashboardEvenWithSameCreatorAndCorrectRevision() throws Exception {
        String a = issue("left");
        String b = issue("right");
        String path = "/api/signal/dashboard";
        String create = """
                {"dashboardKey":"%s","version":"hertzbeat-perses-v1","document":
                {"kind":"Dashboard","metadata":{"name":"%s","project":"hertzbeat"},
                 "spec":{"display":{"name":"Dashboard"},"duration":"30m","variables":[],
                 "panels":{},"layouts":[{"kind":"Grid","spec":{"items":[]}}]}}}
                """.formatted(run, run);
        JsonNode saved = api(a, "PUT", path, create, SUCCESS_CODE).path("data");
        assertEquals("workspace", saved.path("sharingScope").asText());
        assertTrue(api(a, "GET", path, null, SUCCESS_CODE).path("data").toString().contains(run));
        assertFalse(api(b, "GET", path, null, SUCCESS_CODE).path("data").toString().contains(run));
        String delete = path + "/" + run + "?revision=";
        assertEquals(409, send(b, "PUT", path, saved.toString(), null).statusCode());
        assertEquals(409, send(b, "DELETE", delete + saved.path("revision").asLong(), null, null).statusCode());
        JsonNode edited = api(a, "PUT", path, saved.toString(), SUCCESS_CODE).path("data");
        assertEquals(saved.path("revision").asLong() + 1, edited.path("revision").asLong());

        var orphan = dashboards.findByDashboardKey(run).orElseThrow();
        orphan.setWorkspaceId(null);
        long revision = dashboards.saveAndFlush(orphan).getRevision();
        var retry = ((tools.jackson.databind.node.ObjectNode) edited).put("revision", revision);
        for (String caller : List.of(a, b)) {
            assertFalse(api(caller, "GET", path, null, SUCCESS_CODE).path("data").toString().contains(run));
            assertEquals(409, send(caller, "PUT", path, retry.toString(), null).statusCode());
            assertEquals(409, send(caller, "DELETE", delete + revision, null, null).statusCode());
        }
        assertEquals(revision, dashboards.findByDashboardKey(run).orElseThrow().getRevision());
    }

    @Test
    void authenticatesIndependentWorkspacesAndRejectsSpoofedAndMixedOperations() throws Exception {
        String a = issue("left");
        String b = issue("right");
        monitors.saveAllAndFlush(List.of(paused(left, "left"), paused(right, "right")));

        String list = "/api/monitors?ids=" + left + "," + right + "&pageSize=1";
        JsonNode page = api(a, "GET", list, null, SUCCESS_CODE).path("data");
        assertEquals(1, page.path("totalElements").asInt());
        assertEquals(run + "-left", page.path("content").get(0).path("name").asText());
        assertEquals(403, send(a, "GET", list, null, "right").statusCode());

        api(b, "GET", "/api/monitor/" + right, null, SUCCESS_CODE);
        api(a, "GET", "/api/monitor/" + right, null, MONITOR_NOT_EXIST_CODE);
        api(a, "GET", "/api/monitor/" + right + "/investigation?start=1000&end=2000", null, MONITOR_NOT_EXIST_CODE);
        api(a, "GET", "/api/monitor/" + right + "/metrics/cpu", null, MONITOR_NOT_EXIST_CODE);
        api(a, "DELETE", "/api/monitor?id=" + right, null, MONITOR_NOT_EXIST_CODE);

        String mixed = "[" + left + "," + right + "]";
        api(a, "DELETE", "/api/monitors", mixed, PARAM_INVALID_CODE);
        api(a, "POST", "/api/monitors/manage", mixed, PARAM_INVALID_CODE);
        api(a, "GET", "/api/monitors/export?ids=" + left + "," + right, null, PARAM_INVALID_CODE);
        assertEquals(MONITOR_PAUSED_CODE, monitors.findById(left).orElseThrow().getStatus());

        String update = """
                {"monitor":{"id":%d,"name":"%s-new","app":"ping","intervals":60,"jobId":%d},
                 "params":[{"field":"host","paramValue":"127.0.0.1"},{"field":"timeout","paramValue":"3000"}]}
                """.formatted(left, run, right);
        api(a, "PUT", "/api/monitor/" + right, update, PARAM_INVALID_CODE);
        api(a, "PUT", "/api/monitor?id=" + right, update, PARAM_INVALID_CODE);
        assertEquals(run + "-right", monitors.findById(right).orElseThrow().getName());
        api(a, "PUT", "/api/monitor", update, SUCCESS_CODE);
        Monitor saved = monitors.findById(left).orElseThrow();
        assertEquals(run + "-new", saved.getName());
        assertEquals("left", saved.getWorkspaceId());
        assertEquals(left, saved.getJobId());
        assertEquals(2, params.findParamsByMonitorId(left).size());
        assertTrue(params.findParamsByMonitorId(right).isEmpty());
        api(b, "DELETE", "/api/monitor/" + left, null, MONITOR_NOT_EXIST_CODE);
        api(a, "DELETE", "/api/monitor/" + left, null, SUCCESS_CODE);
        assertFalse(monitors.existsById(left));
        assertTrue(monitors.existsById(right));
    }

    private Monitor paused(long id, String workspace) {
        return Monitor.builder().id(id).jobId(id).name(run + "-" + workspace).workspaceId(workspace)
                .app("ping").instance("127.0.0.1").intervals(60).status(MONITOR_PAUSED_CODE).build();
    }

    private String issue(String workspace) throws Exception {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId(workspace);
        SurenessContextHolder.bindSubject(new SurenessSubjectSum.Builder().setPrincipal(run)
                .setRoles(List.of("admin")).build());
        try {
            return accounts.generateToken(run + "-" + workspace, 300L, AuthTokenScopes.API_ADMIN, workspace);
        } finally {
            SurenessContextHolder.unbindSubject();
            AuthTokenRequestContext.clear();
        }
    }

    private JsonNode api(String token, String method, String path, String payload, int code) throws Exception {
        var response = send(token, method, path, payload, null);
        assertEquals(200, response.statusCode(), method + " " + path);
        JsonNode result = JsonUtil.fromJson(response.body());
        assertEquals(code, result.path("code").asInt(-1), method + " " + path);
        return result;
    }

    private HttpResponse<String> send(String token, String method, String path, String payload, String requested) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(15))
                .header("Authorization", "Bearer " + token)
                .header("Content-Type", "application/json")
                .method(method, payload == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(payload));
        if (requested != null) {
            request.header(AuthTokenScopes.WORKSPACE_ID_HEADER, requested);
        }
        return http.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }
}
