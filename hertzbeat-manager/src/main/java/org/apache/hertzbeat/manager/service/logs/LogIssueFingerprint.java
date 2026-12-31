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

package org.apache.hertzbeat.manager.service.logs;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.apache.commons.codec.digest.DigestUtils;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.log.LogSeverityCategory;

/** Version-one issue grouping from stored crash fields. Release and producer line numbers are intentionally variable. */
record LogIssueFingerprint(String key, String service, String type, String message, String frame, String explicitFingerprint) {
    private static final Pattern WORD = Pattern.compile("[\\p{L}_][\\p{L}\\p{M}_]*");
    private static final Pattern VARIABLE = Pattern.compile("\"(?:\\\\.|[^\"\\\\])*+\"|'(?:\\\\.|[^'\\\\])*+'|\\([^()]*+\\)|\\b\\d[\\p{L}\\p{N}_]*+");

    static LogIssueFingerprint identify(LogEntry row) {
        if (!LogSeverityCategory.ERROR.matches(row.getSeverityNumber()) && !LogSeverityCategory.FATAL.matches(row.getSeverityNumber())) return null;
        String service = text(row.getResource(), "service.name", "service_name");
        if (service == null) return null;
        String namespace = text(row.getResource(), "service.namespace", "service_namespace");
        var fields = row.getAttributes();
        var body = row.getBody() instanceof Map<?, ?> map ? map : Map.of();
        String type = first(fields, body, "exception.type", "error.type", "error.kind");
        String message = first(fields, body, "exception.message", "error.message");
        String logMessage = row.getBody() instanceof String text ? text : null;
        Object override = value(fields, "error.fingerprint");
        if (!(override instanceof String)) override = value(body, "error.fingerprint");
        if (override instanceof String exact) {
            return new LogIssueFingerprint(digest(namespace, service, "explicit", exact), service, type,
                    message == null ? logMessage : message, null, exact);
        }
        String stack = first(fields, body, "exception.stacktrace", "error.stack", "error.stack_trace");
        if (message == null) {
            message = LogIssueStack.reportedMessage(type, stack);
        }
        var exception = LogIssueStack.read(type, message == null ? logMessage : message, stack);
        if (exception == null) {
            return null;
        }
        String words = String.join(" ", WORD.matcher(VARIABLE.matcher(exception.message()).replaceAll(" "))
                .results().map(match -> match.group()).toList());
        String key = digest(namespace, service, "default", exception.type(), words, exception.frame());
        return new LogIssueFingerprint(key, service, exception.type(), exception.message(), exception.frame(), null);
    }

    private static String digest(String namespace, String service, String... parts) {
        var md = DigestUtils.getSha256Digest();
        for (var field : java.util.stream.Stream.concat(java.util.stream.Stream.of("log-issue-v1",
                namespace == null ? "" : namespace, service), java.util.Arrays.stream(parts)).toList()) {
            byte[] bytes = field.getBytes(StandardCharsets.UTF_8);
            md.update(ByteBuffer.allocate(Integer.BYTES).putInt(bytes.length).array());
            md.update(bytes);
        }
        return HexFormat.of().formatHex(md.digest());
    }

    static String user(LogEntry row) {
        return identity(row, List.of("user.id", "usr.id", "enduser.id"));
    }

    static String session(LogEntry row) {
        return identity(row, List.of("session.id"));
    }

    private static String identity(LogEntry row, List<String> keys) {
        String found = null;
        for (var map : List.of(row.getAttributes() == null ? Map.of() : row.getAttributes(),
                row.getResource() == null ? Map.of() : row.getResource(),
                row.getBody() instanceof Map<?, ?> body ? body : Map.of())) {
            for (String key : keys) {
                for (Object raw : new Object[]{map.get(key), nested(map, key)}) {
                    if (raw instanceof String observed && !observed.isBlank()) {
                        if (found != null && !found.equals(observed)) {
                            return null;
                        }
                        found = observed;
                    }
                }
            }
        }
        return found;
    }

    static String summary(String raw) {
        return raw == null || raw.length() <= 240 ? raw : raw.substring(0, 239) + "…";
    }

    private static String first(Map<?, ?> attributes, Map<?, ?> body, String... keys) {
        String found = text(attributes, keys);
        return found == null ? text(body, keys) : found;
    }

    static String text(Map<?, ?> map, String... keys) {
        for (String key : keys) {
            if (value(map, key) instanceof String found && !found.isBlank()) return found;
        }
        return null;
    }

    private static Object value(Map<?, ?> map, String key) {
        if (map == null) return null;
        if (map.containsKey(key)) return map.get(key);
        return nested(map, key);
    }

    private static Object nested(Map<?, ?> map, String key) {
        Object current = map;
        for (String part : key.split("\\.")) {
            if (!(current instanceof Map<?, ?> nested)) return null;
            current = nested.get(part);
        }
        return current;
    }
}
