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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository.Status;
import org.junit.jupiter.api.Test;

class GreptimeLogSourceEventTest {
    private static final String TIME = "2026-01-01T00:00:00.000000001Z";
    private static final String ATTRS = "{\"log.file.path\":\"/logs/app.json\",\"log.file.name\":\"app.json\",\"log.record.uid\":\"id\"}";
    private static final String BODY = "{\"event_id\":\"id\",\"timestamp\":\"" + TIME + "\",\"n\":9007199254740993}";

    private static Map<String, Object> variant(String body, String attributes) {
        return Map.of("log_record_uid", "id", "time_unix_nano", 1767225600000000001L, "source_attributes", attributes,
                "body", body, "envelope_rank", 1L, "observed_time_unix_nano", 10L, "last_observed_ns", 12L);
    }

    @Test
    void acceptsTheProducerIdExactClockAndContentInEitherObjectOrder() {
        var left = variant(BODY, ATTRS);
        var right = variant("{\"n\":9007199254740993,\"timestamp\":\"" + TIME + "\",\"event_id\":\"id\"}", ATTRS);
        assertEquals(Status.AVAILABLE, GreptimeLogSourceEvent.verify(List.of(left, right)));
        assertEquals(Status.MALFORMED_DATA, GreptimeLogSourceEvent.verify(List.of(left, variant(BODY.replace("993", "992"), ATTRS))));
        assertEquals(Status.MALFORMED_DATA, GreptimeLogSourceEvent.verify(List.of(variant(BODY.replace("001Z", "002Z"), ATTRS))));
        assertEquals(Status.MALFORMED_DATA, GreptimeLogSourceEvent.verify(List.of(variant(BODY, ATTRS.replace("/logs/app", "/other/different")))));
    }

    @Test
    void keepsNestedAndNonStringIngestAttributesAsSourceEvidence() {
        var a = ATTRS.replace("{", "{\"nested\":{\"hertzbeat.ingest_id\":42},");
        var b = a.replace(":42", ":43");
        assertEquals(Status.MALFORMED_DATA, GreptimeLogSourceEvent.verify(List.of(variant(BODY, a), variant(BODY, b))));
        assertEquals(Status.MALFORMED_DATA, GreptimeLogSourceEvent.verify(List.of(variant(BODY, ATTRS),
                variant(BODY, ATTRS.replace("{", "{\"hertzbeat.ingest_id\":42,")))));
    }

    @Test
    void reportsAnIncompleteProofWhenTheRepresentationWindowOverflows() {
        assertEquals(Status.LIMIT_EXCEEDED, GreptimeLogSourceEvent.verify(Collections.nCopies(
                GreptimeLogSourceEvent.VARIANT_LIMIT + 1, variant(BODY, ATTRS))));
    }

    @Test
    void preservesNumericTokensArrayOrderAndRejectsAmbiguousDocuments() {
        var value = LogRecordJson.object("{\"n\":-0.0,\"a\":[1,2],\"v\":1.00000000000000001}");
        for (String changed : List.of("{\"n\":0.0,\"a\":[1,2],\"v\":1.00000000000000001}",
                "{\"n\":-0.0,\"a\":[2,1],\"v\":1.00000000000000001}", "{\"n\":-0.0,\"a\":[1,2],\"v\":1.0}")) {
            assertNotEquals(value, LogRecordJson.object(changed));
        }
        assertNull(LogRecordJson.object("{\"k\":1,\"k\":2}"));
        assertNull(LogRecordJson.object("{\"k\":1}{}"));
        assertNull(LogRecordJson.object("{\"k\":"));
    }
}
