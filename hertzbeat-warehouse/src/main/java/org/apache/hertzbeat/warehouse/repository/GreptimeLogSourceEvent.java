/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

package org.apache.hertzbeat.warehouse.repository;

import java.time.DateTimeException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.Status;

/** Source evidence used only to resolve an ambiguous selected UID, before display truncation. */
record GreptimeLogSourceEvent(Object body, Map<String, Object> attributes) {
    static final int VARIANT_LIMIT = 64;
    private static final Pattern DOCKER = Pattern.compile("([a-f0-9]{64}):(stdout|stderr):([^ ]+):([0-9]+)");

    static Status verify(List<Map<String, Object>> rows) {
        if (rows.isEmpty()) return Status.AVAILABLE;
        var first = rows.getFirst();
        if (rows.size() == 1 && Objects.equals(first.get("observed_time_unix_nano"), first.get("last_observed_ns"))) {
            return Status.AVAILABLE;
        }
        // The largest envelope rank is first, even if the bounded proof overflows.
        if (!"1".equals(String.valueOf(first.get("envelope_rank")))) return Status.MALFORMED_DATA;
        var expected = from(first);
        if (expected == null || rows.stream().skip(1).anyMatch(row -> !expected.equals(from(row)))) {
            return Status.MALFORMED_DATA;
        }
        return rows.size() > VARIANT_LIMIT ? Status.LIMIT_EXCEEDED : Status.AVAILABLE;
    }

    private static GreptimeLogSourceEvent from(Map<String, Object> row) {
        var attributes = LogRecordJson.object(row.get("source_attributes"));
        if (attributes == null || !(row.get("log_record_uid") instanceof String uid)
                || !uid.equals(attributes.get("log.record.uid"))) return null;
        if (attributes.get("hertzbeat.ingest_id") instanceof String) {
            attributes.remove("hertzbeat.ingest_id");
        }
        var time = String.valueOf(row.get("time_unix_nano"));
        if (docker(attributes, row.get("container_id"), uid, time)) {
            attributes.remove("log.file.name");
            return new GreptimeLogSourceEvent(row.get("body"), attributes);
        }
        if (!hasFileLocation(attributes)) return null;
        var document = LogRecordJson.object(row.get("body"));
        if (document == null) return null;
        boolean sourceId = uid.equals(document.get("event_id")) && matchesTime(document.get("timestamp"), time);
        boolean cloudTrail = uid.equals(document.get("eventID")) && matchesTime(document.get("eventTime"), time)
                && document.get("eventSource") instanceof String && document.get("eventName") instanceof String;
        return sourceId || cloudTrail ? new GreptimeLogSourceEvent(document, attributes) : null;
    }

    private static boolean hasFileLocation(Map<String, Object> attributes) {
        if (!(attributes.get("log.file.path") instanceof String path) || !(attributes.get("log.file.name") instanceof String file)
                || file.isBlank()) return false;
        int directory = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
        return directory >= 0 && path.substring(directory + 1).equals(file);
    }

    private static boolean docker(Map<String, Object> attributes, Object container, String uid, String time) {
        var parts = DOCKER.matcher(uid);
        if (!parts.matches() || !parts.group(1).equals(container) || !parts.group(2).equals(attributes.get("log.iostream"))
                || !matchesTime(parts.group(3), time) || !(attributes.get("log.file.name") instanceof String filename)
                || !new LogRecordJson.NumberToken(parts.group(4)).equals(attributes.get("log.file.record_offset"))) return false;
        String base = container + "-json.log";
        return filename.equals(base) || filename.startsWith(base + ".") && filename.substring(base.length() + 1).matches("[1-9][0-9]*");
    }

    private static boolean matchesTime(Object raw, String nanos) {
        if (!(raw instanceof String text)) return false;
        try {
            var instant = Instant.parse(text);
            return instant.equals(Instant.ofEpochSecond(0, Long.parseLong(nanos)));
        } catch (DateTimeException | NumberFormatException invalid) {
            return false;
        }
    }
}
