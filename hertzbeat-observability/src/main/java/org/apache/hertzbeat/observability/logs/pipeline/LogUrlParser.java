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

package org.apache.hertzbeat.observability.logs.pipeline;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.ArrayValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.KeyValueList;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;

/** Parses an observed URL locally, retaining repeated query parameters in their original order. */
final class LogUrlParser {
    private LogUrlParser() { }

    static AnyValue details(String source) {
        var uri = URI.create(source);
        if (uri.isOpaque() || uri.getHost() == null && (uri.getRawAuthority() != null || !source.startsWith("/"))) {
            return null;
        }
        var fields = KeyValueList.newBuilder();
        if (uri.getScheme() != null) {
            add(fields, "scheme", LogAttributeParser.text(uri.getScheme().toLowerCase(Locale.ROOT)));
        }
        if (uri.getHost() != null) {
            add(fields, "host", LogAttributeParser.text(uri.getHost()));
        }
        int port = uri.getPort();
        if (port < 0 && "https".equalsIgnoreCase(uri.getScheme())) {
            port = 443;
        } else if (port < 0 && "http".equalsIgnoreCase(uri.getScheme())) {
            port = 80;
        }
        if (port >= 0) {
            add(fields, "port", AnyValue.newBuilder().setIntValue(port).build());
        }
        add(fields, "path", LogAttributeParser.text(uri.getRawPath()));
        if (uri.getRawQuery() != null) {
            add(fields, "queryString", parameters(uri.getRawQuery()));
        }
        if (uri.getRawFragment() != null) {
            add(fields, "fragment", LogAttributeParser.text(uri.getRawFragment()));
        }
        return AnyValue.newBuilder().setKvlistValue(fields).build();
    }

    private static AnyValue parameters(String query) {
        var values = new LinkedHashMap<String, List<AnyValue>>();
        for (String part : query.split("&")) {
            int split = part.indexOf('=');
            String key = URLDecoder.decode(split < 0 ? part : part.substring(0, split), StandardCharsets.UTF_8);
            if (!key.isEmpty()) {
                String value = split < 0 ? "" : URLDecoder.decode(part.substring(split + 1), StandardCharsets.UTF_8);
                values.computeIfAbsent(key, ignored -> new ArrayList<>()).add(LogAttributeParser.queryValue(key, value));
            }
        }
        var fields = KeyValueList.newBuilder();
        values.forEach((key, items) -> add(fields, key, items.size() == 1 ? items.getFirst()
                : AnyValue.newBuilder().setArrayValue(ArrayValue.newBuilder().addAllValues(items)).build()));
        return AnyValue.newBuilder().setKvlistValue(fields).build();
    }

    private static void add(KeyValueList.Builder fields, String key, AnyValue value) {
        fields.addValues(KeyValue.newBuilder().setKey(key).setValue(value));
    }
}
