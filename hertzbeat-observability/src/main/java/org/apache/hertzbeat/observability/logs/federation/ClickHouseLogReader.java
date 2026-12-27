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

package org.apache.hertzbeat.observability.logs.federation;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Pushes a fixed, parameterized SELECT to an operator-configured view. */
@Component
class ClickHouseLogReader {
    static final int MAX_ROWS = 200;
    private static final int MAX_BYTES = 1_048_576;
    private static final ObjectMapper JSON = new ObjectMapper().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final String SQL = """
            SELECT workspace_id, event_id, toString(toUnixTimestamp64Nano(event_time)) AS time_ns, service, status, raw
            FROM %s
            WHERE workspace_id = unhex({ws:String})
              AND event_time >= fromUnixTimestamp64Milli({start:Int64}) AND event_time < fromUnixTimestamp64Milli({end:Int64})
              AND ({svc:String} = '' OR service = unhex({svc:String}))
              AND ({level:String} = '' OR status = unhex({level:String}))
            LIMIT %d FORMAT JSON
            """;

    List<FederatedLogResult.Event> read(FederatedLogSources.Source source, long start, long end, String service, String status) {
        String query = SQL.formatted(source.table(), MAX_ROWS + 1);
        String params = "?wait_end_of_query=1&param_start=" + start + "&param_end=" + end
                + "&param_ws=" + hex(source.workspace()) + "&param_svc=" + hex(service) + "&param_level=" + hex(status)
                + "&query=" + URLEncoder.encode(query, StandardCharsets.UTF_8);
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) URI.create(source.endpoint() + params).toURL().openConnection(Proxy.NO_PROXY);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(2500);
            connection.setReadTimeout(7000);
            String credentials = source.username() + ":" + source.password();
            connection.setRequestProperty("Authorization", "Basic " + Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8)));
            int code = connection.getResponseCode();
            if (code != 200) {
                // ClickHouse also reports ACCESS_DENIED as HTTP 500 with its native exception code.
                boolean denied = code == 401 || code == 403 || "497".equals(connection.getHeaderField("X-ClickHouse-Exception-Code"));
                throw problem(source, denied ? "source_denied" : "source_unavailable", HttpStatus.SERVICE_UNAVAILABLE);
            }
            try (var input = connection.getInputStream()) {
                byte[] bytes = input.readNBytes(MAX_BYTES + 1);
                if (bytes.length > MAX_BYTES) {
                    throw problem(source, "source_limit", HttpStatus.UNPROCESSABLE_ENTITY);
                }
                return parse(source, JSON.readTree(bytes), start, end, service, status);
            }
        } catch (JsonProcessingException ex) {
            throw malformed(source);
        } catch (IOException ex) {
            throw problem(source, "source_unavailable", HttpStatus.SERVICE_UNAVAILABLE);
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private static List<FederatedLogResult.Event> parse(FederatedLogSources.Source source, JsonNode doc, long start, long end,
                                                       String service, String status) {
        var rows = doc == null ? null : doc.path("data");
        if (rows == null || !rows.isArray() || !doc.path("rows").isInt() || doc.path("rows").intValue() != rows.size()) {
            throw malformed(source);
        }
        if (rows.size() > MAX_ROWS) {
            throw problem(source, "source_limit", HttpStatus.UNPROCESSABLE_ENTITY);
        }
        var records = new ArrayList<FederatedLogResult.Event>(rows.size());
        for (var row : rows) {
            var event = new FederatedLogResult.Event(text(source, row, "event_id"), text(source, row, "time_ns"),
                    text(source, row, "service"), text(source, row, "status"), text(source, row, "raw"));
            long ms;
            try {
                ms = Math.floorDiv(Long.parseLong(event.timeNs()), 1_000_000L);
            } catch (NumberFormatException ex) {
                throw malformed(source);
            }
            if (!source.workspace().equals(text(source, row, "workspace_id")) || event.uid().isBlank() || event.raw().isEmpty()
                    || ms < start || ms >= end || (!service.isEmpty() && !service.equals(event.service()))
                    || (!status.isEmpty() && !status.equals(event.status()))) {
                throw malformed(source);
            }
            records.add(event);
        }
        return records;
    }

    private static String text(FederatedLogSources.Source source, JsonNode row, String field) {
        var value = row.path(field);
        if (!value.isTextual()) {
            throw malformed(source);
        }
        return value.textValue();
    }

    private static String hex(String value) {
        return HexFormat.of().formatHex(value.getBytes(StandardCharsets.UTF_8));
    }

    private static ResponseStatusException malformed(FederatedLogSources.Source source) {
        return problem(source, "source_malformed", HttpStatus.BAD_GATEWAY);
    }

    private static ResponseStatusException problem(FederatedLogSources.Source source, String reason, HttpStatus status) {
        return new ResponseStatusException(status, reason + ":" + source.id());
    }
}
