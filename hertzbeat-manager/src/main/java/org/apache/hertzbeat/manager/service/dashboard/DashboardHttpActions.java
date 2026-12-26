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

package org.apache.hertzbeat.manager.service.dashboard;

import static org.apache.hertzbeat.manager.service.dashboard.DashboardActionTemplate.JSON;
import static org.apache.hertzbeat.manager.service.dashboard.DashboardActionTemplate.require;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** Resolves saved definitions and performs explicitly requested single-row HTTP actions. */
@Service
@EnableConfigurationProperties(DashboardActionTargets.class)
public class DashboardHttpActions {

    private static final Set<String> METHODS = Set.of("GET", "POST", "PUT", "PATCH", "DELETE");
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    private final DashboardActionTargets targets;
    private final SignalDashboardDao dashboards;
    private final Environment environment;

    public DashboardHttpActions(DashboardActionTargets targets, SignalDashboardDao dashboards, Environment environment) {
        this.targets = targets;
        this.dashboards = dashboards;
        this.environment = environment;
    }

    /** Exactly what the editor can display before sending. */
    public record Preview(String method, String url, Map<String, String> headers, String body) {
    }

    /** Contains the credential property name, never the secret. */
    public record Prepared(Preview preview, String credentialProperty, Set<String> responseFields) {
    }

    /** Includes only explicitly designated public fields from the receiver. */
    public record Receipt(int status, long elapsedMs, Map<String, String> result) {
    }

    public Prepared saved(String workspace, String key, long revision, String panelId, int index, JsonNode row) {
        var dashboard = dashboards.findByDashboardKey(key)
                .filter(d -> workspace.equals(d.getWorkspaceId()) && d.getDocument() != null)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (dashboard.getRevision() != revision) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Dashboard revision changed");
        }
        var panel = JSON.readTree(dashboard.getDocument()).path("spec").path("panels").path(panelId);
        var actions = panel.at("/spec/plugin/spec/actions");
        require(actions.isObject() && actions.path("enabled").asBoolean(true) && index >= 0);
        return prepare(workspace, actions.path("actionsList").path(index), row);
    }

    public Prepared prepare(String workspace, JsonNode action, JsonNode row) {
        require(row != null && row.isObject() && row.toString().length() <= 32_768);
        var target = target(workspace, action);
        require(action.path("enabled").asBoolean(true));
        String[] url = action.path("url").asString().split("\\?", 2);
        URI expanded = DashboardActionTemplate.url(target.url(), url.length > 1 ? url[1] : "", row);
        String method = action.path("method").asString();
        String contentType = action.path("contentType").asString("none");
        String body = DashboardActionTemplate.body(action.path("bodyTemplate").asString(""), "json".equals(contentType), row);
        require(body.length() <= 16_384 && (body.isEmpty() || (!"GET".equals(method) && !"none".equals(contentType))));
        Map<String, String> headers = headers(target, action, row);
        if (!"none".equals(contentType)) {
            headers.put("Content-Type", "json".equals(contentType) ? "application/json" : "text/plain; charset=utf-8");
        }
        String credential = credential(target, action);
        if (credential != null) {
            headers.put("Authorization", "[redacted]");
        }
        return new Prepared(new Preview(method, expanded.toASCIIString(), Map.copyOf(headers), body), credential, target.responseFields());
    }

    public void authorizeDocument(String workspace, JsonNode document) {
        for (JsonNode panel : document.at("/spec/panels")) {
            for (JsonNode action : panel.at("/spec/plugin/spec/actions/actionsList")) {
                var target = target(workspace, action);
                credential(target, action);
                action.path("headers").propertyNames().forEach(name -> requireHeader(target, name));
            }
        }
    }

    private DashboardActionTargets.Target target(String workspace, JsonNode action) {
        require(action != null && action.isObject() && "webhook".equals(action.path("type").asString(""))
                && action.toString().length() <= 16_384 && METHODS.contains(action.path("method").asString(""))
                && "individual".equals(action.path("batchMode").asString(""))
                && Set.of("json", "text", "none").contains(action.path("contentType").asString("none")));
        String url = action.path("url").asString("");
        require(workspace != null);
        return targets.require(workspace, url.split("\\?", 2)[0], action.path("method").asString());
    }

    private String credential(DashboardActionTargets.Target target, JsonNode action) {
        if (!action.has("credentialRef")) {
            return null;
        }
        var property = target.credentials().get(action.path("credentialRef").asString(""));
        require(property != null && !property.isBlank());
        return property;
    }

    private Map<String, String> headers(DashboardActionTargets.Target target, JsonNode action, JsonNode row) {
        Map<String, String> headers = new LinkedHashMap<>();
        var input = action.path("headers");
        require(input.isMissingNode() || (input.isObject() && input.size() <= 16));
        input.properties().forEach(entry -> {
            requireHeader(target, entry.getKey());
            require(entry.getValue().isTextual());
            String value = DashboardActionTemplate.expand(entry.getValue().asString(), row, false);
            require(value.length() <= 2048 && value.chars().allMatch(c -> c >= 32 && c < 127));
            headers.put(entry.getKey(), value);
        });
        return headers;
    }

    private void requireHeader(DashboardActionTargets.Target target, String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        require(name.matches("[A-Za-z][A-Za-z0-9-]{0,63}") && !lower.matches(".*(auth|cookie|token|secret|key).*")
                && !Set.of("host", "connection", "content-length", "content-type", "transfer-encoding", "upgrade", "expect").contains(lower)
                && target.headers().stream().anyMatch(name::equalsIgnoreCase));
    }

    public Receipt send(Prepared prepared) {
        var preview = prepared.preview();
        var builder = HttpRequest.newBuilder(URI.create(preview.url())).timeout(Duration.ofSeconds(8));
        preview.headers().forEach((key, value) -> {
            if (!"Authorization".equals(key)) {
                builder.header(key, value);
            }
        });
        String secret = prepared.credentialProperty() == null ? null : environment.getProperty(prepared.credentialProperty());
        if (prepared.credentialProperty() != null) {
            if (secret == null || secret.isBlank()) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Dashboard action credential unavailable");
            }
            builder.header("Authorization", "Bearer " + secret);
        }
        var body = preview.body().isEmpty() ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofString(preview.body(), StandardCharsets.UTF_8);
        long start = System.nanoTime();
        try {
            var response = HTTP.send(builder.method(preview.method(), body).build(),
                    HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(), 65_536));
            return new Receipt(response.statusCode(), (System.nanoTime() - start) / 1_000_000,
                    publicResult(response.body(), prepared.responseFields(), secret));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Dashboard action interrupted");
        } catch (IOException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Dashboard action response unavailable");
        }
    }

    private Map<String, String> publicResult(byte[] body, Set<String> fields, String secret) {
        Map<String, String> result = new LinkedHashMap<>();
        if (fields.isEmpty() || body.length == 0) {
            return result;
        }
        try {
            var data = JSON.readTree(body);
            for (String name : fields) {
                var value = data.path(name);
                if (value.isNumber() || value.isBoolean() || value.isTextual()) {
                    String text = value.asText();
                    if (secret != null) {
                        text = text.replace(secret, "[redacted]");
                    }
                    result.put(name, text.substring(0, Math.min(text.length(), 512)));
                }
            }
        } catch (tools.jackson.core.JacksonException ignored) {
            // Only JSON object fields designated by the target owner may leave the manager.
        }
        return result;
    }
}
