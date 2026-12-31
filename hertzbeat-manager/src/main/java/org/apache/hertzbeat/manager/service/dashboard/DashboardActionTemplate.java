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

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Expands single selected rows using the Perses field, index and count tokens. */
final class DashboardActionTemplate {
    static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Pattern TOKEN = Pattern.compile("\\$\\{__data\\.(?:fields\\[\"([^\"\\]\\p{Cntrl}]{1,256})\"\\]|(index|count))}");

    private DashboardActionTemplate() {
    }

    static URI url(String base, String query, JsonNode row) {
        require(query.indexOf('#') < 0);
        String result = expand(query, row, true);
        require(result.length() <= 4096);
        try {
            return URI.create(query.isEmpty() ? base : base + "?" + result);
        } catch (IllegalArgumentException ex) {
            throw invalid();
        }
    }

    static String expand(String template, JsonNode row, boolean encode) {
        require(!TOKEN.matcher(template).replaceAll("").contains("$" + "{"));
        Matcher matcher = TOKEN.matcher(template);
        return matcher.replaceAll(match -> {
            JsonNode value = field(match.group(1), match.group(2), row);
            String text = value.isTextual() ? value.asString() : value.toString();
            return Matcher.quoteReplacement(encode ? URLEncoder.encode(text, StandardCharsets.UTF_8).replace("+", "%20") : text);
        });
    }

    private static JsonNode field(String name, String meta, JsonNode row) {
        if (meta != null) {
            return JSON.valueToTree("index".equals(meta) ? 0 : 1);
        }
        JsonNode value = row.get(name);
        if (value == null) {
            value = row.path("labels").get(name);
        }
        require(value != null);
        return value;
    }

    static String body(String template, boolean json, JsonNode row) {
        if (template.isEmpty()) {
            return "";
        }
        if (!json) {
            return expand(template, row, false);
        }
        try {
            return jsonValue(JSON.readTree(template), row).toString();
        } catch (tools.jackson.core.JacksonException ex) {
            throw invalid();
        }
    }

    private static JsonNode jsonValue(JsonNode value, JsonNode row) {
        if (value.isObject()) {
            var result = JSON.createObjectNode();
            value.properties().forEach(entry -> result.set(entry.getKey(), jsonValue(entry.getValue(), row)));
            return result;
        }
        if (value.isArray()) {
            var result = JSON.createArrayNode();
            value.forEach(item -> result.add(jsonValue(item, row)));
            return result;
        }
        if (!value.isTextual()) {
            return value;
        }
        String text = value.asString();
        Matcher token = TOKEN.matcher(text);
        return token.matches() ? field(token.group(1), token.group(2), row) : JSON.valueToTree(expand(text, row, false));
    }

    static void require(boolean condition) {
        if (!condition) {
            throw invalid();
        }
    }

    static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Invalid dashboard action or selected field");
    }
}
