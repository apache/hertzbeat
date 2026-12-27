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

package org.apache.hertzbeat.manager.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.node.ObjectNode;

/** A finding retains its historical log and exact query after the original log expires. */
class LogFindingDocumentTest {
    private static final String CELL = """
            {"kind":"log","title":"Order failure","excerpt":"constraint failed","query":{
            "signal":"logs","timeRange":"last-30m","source":"self","start":1000,"end":2000,"timeZone":"UTC",
            "serviceName":"checkout","query":"error","searchSyntax":"structured-v1"},"record":{
            "logRecordUid":"order:failure","timeUnixNano":"1001000000","observedTimeUnixNano":null,
            "severityNumber":17,"severityText":"ERROR","body":"UNIQUE constraint failed: orders.id","attributes":null,
            "droppedAttributesCount":0,"traceId":null,"spanId":null,"traceFlags":0,"resource":{"service.name":"checkout"},
            "resourceSchemaUrl":null,"instrumentationScope":null,"scopeSchemaUrl":null}}
            """;

    @Test
    void retainsRecordAndQueryCells() {
        var cell = cell();
        roundTrip(cell);
        var search = cell.deepCopy();
        search.remove("record");
        search.remove("excerpt");
        roundTrip(search);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"source\":\"all\"}", "{\"end\":1000}", "{\"workSpace\":\"elsewhere\"}",
        "{\"live\":true}", "{\"timeZone\":\"invalid/zone\"}", "{\"logRecordUid\":\"someone-else\"}"})
    void rejectsChangedScope(String override) {
        var cell = (ObjectNode) ExploreEvidenceDocument.JSON.readTree(CELL);
        ((ObjectNode) cell.get("query")).setAll((ObjectNode) ExploreEvidenceDocument.JSON.readTree(override));
        rejects(cell);
    }

    @ParameterizedTest
    @ValueSource(strings = {"logView", "logAnalysis", "logTransactions", "logCalculated", "logCalculatedV2",
        "logSubquery", "logSort", "logGroupSelection", "logNumericRange", "logReferenceJoin"})
    void rejectsUnrecognizedDescriptorVersions(String key) {
        var cell = cell();
        query(cell).put(key, "{\"version\":99}");
        rejects(cell);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "severityCategory|NOTICE", "resourceFilter|region", "attributeFilter|latency", "entityId|0", "entityId|checkout",
        "query|checkout OR", "logAggregation|transactions", "logAggregation|calculated", "searchSyntax|structured-v2",
        "logSort|{\"version\":1,\"field\":\"calculated:cost\",\"type\":\"number\",\"direction\":\"asc\"}",
        "logTransactions|{\"version\":2,\"field\":\"attribute:order\",\"order\":\"related-count-desc\",\"limit\":2}",
        "logCalculated|{\"version\":1,\"name\":\"cost\",\"kind\":\"formula\",\"left\":\"attribute:a\",\"operator\":\"?\",\"right\":\"attribute:b\"}",
        "logSubquery|{\"version\":2,\"mainField\":\"builtin:serviceName\",\"operator\":\"in\",\"reference\":{}}",
        "logView|{\"version\":1,\"density\":\"compact\",\"wrap\":true,\"columns\":[{\"kind\":\"message\",\"width\":32}]}",
        "logView|{\"version\":1,\"density\":\"compact\",\"wrap\":true,\"columns\":[{\"kind\":\"message\"}],\"rowHeight\":\"giant\"}",
        "logAnalysis|{\"version\":1,\"representation\":\"table\",\"limit\":20,\"order\":\"measure-desc\",\"minCount\":1}"
    })
    void rejectsUnsupportedSettings(String key, String value) {
        var cell = cell();
        query(cell).put(key, value);
        rejects(cell);
    }

    @Test
    void retainsAppliedAndDormantDisplaySettingsAndTypedFiltersExactly() {
        var cell = cell();
        var query = query(cell);
        query.put("severityCategory", "WARN").put("attributeFilter", "order EXISTS")
                .put("resourceFilter", "region=west").put("hideNoise", true)
                .put("logView", """
                        {"version":1,"columns":[{"kind":"message","width":144},
                        {"kind":"field","scope":"attributes","path":["order","id"],"width":192}],
                        "wrap":false,"density":"comfortable","rowHeight":"large","contentDisplay":"stack",
                        "showContent":true,"standardizeHeaders":false,"showTimeline":true}
                        """)
                .put("logSort", "{\"version\":1,\"field\":\"attribute:cost\",\"type\":\"number\",\"direction\":\"asc\"}")
                .put("logGroupSelection", "{\"version\":1,\"groups\":[{\"field\":\"attribute:order\",\"kind\":\"value\",\"value\":\" A \"}]}")
                .put("logNumericRange", "{\"version\":1,\"field\":\"attribute:cost\",\"min\":0,\"max\":3.5}");
        for (String representation : List.of("logs", "table", "toplist", "timeseries", "pie", "treemap")) {
            query.put("logAnalysis", """
                    {"version":1,"representation":"%s","measure":{"function":"count"},
                    "order":"count-desc","limit":20,"minCount":1,"intervalMs":60000}
                    """.formatted(representation));
            roundTrip(cell);
        }
        query.put("sort", "oldest");
        rejects(cell);
    }

    @Test
    void retainsLegacyCalculatedAndTransactionDefinitionsAndCurrentReferenceFilters() {
        var cell = cell();
        var query = query(cell);
        query.put("logCalculated", """
                {"version":1,"kind":"extract","name":"order","source":"body","before":"order=","after":" "}
                """).put("logAggregation", "calculated");
        roundTrip(cell);
        query.remove("logCalculated");
        query.put("logTransactions", """
                {"version":2,"field":"attribute:order","limit":10,"order":"related-count-desc","startQuery":"started"}
                """).put("logAggregation", "transactions");
        roundTrip(cell);
        query.put("logSubquery", """
                {"version":2,"mainField":"builtin:serviceName","operator":"in","reference":{"table":"owners","column":"service"}}
                """);
        rejects(cell);
        query.remove("logTransactions");
        query.put("logAggregation", "fields");
        roundTrip(cell);
        query.put("logReferenceJoin", query.get("logSubquery").stringValue());
        rejects(cell);
    }

    @Test
    void checksCalculatedReferencesWhilePreservingAuthoredDefinitions() {
        var cell = cell();
        var query = query(cell);
        query.put("searchSyntax", "structured-v2").put("query", "#cost:>1")
                .put("logCalculatedV2", """
                        {"version":2,"nextFieldSeq":4,"fields":[{"id":"c2","kind":"formula","name":"cost","expression":"2+1"}]}
                        """)
                .put("logSort", "{\"version\":1,\"field\":\"calculated:cost\",\"direction\":\"desc\",\"type\":\"number\"}")
                .put("logAnalysis", """
                        {"version":1,"representation":"timeseries","measure":{"function":"avg","field":"calculated:cost"},
                        "limit":5,"order":"measure-desc","minCount":1}
                        """);
        roundTrip(cell);
        query.put("logAnalysis", query.get("logAnalysis").stringValue().replace("calculated:cost", "calculated:retired"));
        rejects(cell);
        query.remove("logAnalysis");
        query.put("query", "#retired:>1");
        rejects(cell);
        query.remove("query");
        query.put("logCalculatedV2", query.get("logCalculatedV2").stringValue().replace("\"nextFieldSeq\":4", "\"nextFieldSeq\":2"));
        rejects(cell);
    }

    @Test
    void retainsOlderAndCurrentRecordShapesAndChecksFixedScope() {
        var cell = cell();
        var record = (ObjectNode) cell.get("record");
        record.put("timeUnixNano", "9223372036854775807");
        record.putObject("body").putArray("parts").add("order").add(2).addNull();
        var scope = record.putObject("instrumentationScope");
        scope.put("name", "shop").putNull("version").put("droppedAttributesCount", 0).putObject("attributes").put("sampled", true);
        roundTrip(cell);
        record.put("eventName", "order.failed");
        roundTrip(cell);
        query(cell).put("hideInternal", true);
        rejects(cell);
        query(cell).remove("hideInternal");
        query(cell).put("monitorId", "9");
        rejects(cell);
        query(cell).remove("monitorId");
        query(cell).put("timeZone", "america/new_york");
        roundTrip(cell);
        record.put("observedTimeUnixNano", "9223372036854775808");
        rejects(cell);
    }

    @Test
    void preservesBrowserTimeZonesAndDeclinesJavaOnlyOffsets() {
        var cell = cell();
        for (String zone : List.of("utc", "Asia/Shanghai", "+05:30", "+23:59")) {
            query(cell).put("timeZone", zone);
            roundTrip(cell);
        }
        for (String zone : List.of("Z", "UTC+05:00", "+24:00")) {
            query(cell).put("timeZone", zone);
            rejects(cell);
        }
    }

    @Test
    void rejectsValuesTheHistoricalReaderTrimsToEmpty() {
        var cell = cell();
        query(cell).put("severityText", "\u00a0");
        rejects(cell);
        query(cell).remove("severityText");
        cell.put("title", "\ufeff");
        rejects(cell);
    }

    @Test
    void rejectsAnEmptyTransactionBoundaryAfterDisplayTrimming() {
        var cell = cell();
        query(cell).put("logTransactions", """
                {"version":2,"field":"attribute:order","limit":10,"order":"related-count-desc","startQuery":"\u00a0"}
                """);
        rejects(cell);
    }

    @Test
    void rejectsRecordNumbersOutsideTheReadersFiniteJsonRange() {
        var cell = cell();
        var record = (ObjectNode) cell.get("record");
        record.set("body", ExploreEvidenceDocument.JSON.readTree("{\"amounts\":[1e400]}"));
        rejects(cell);
        record.set("body", ExploreEvidenceDocument.JSON.readTree("{\"amounts\":[1e300,\"Infinity\",null]}"));
        roundTrip(cell);
    }

    @Test
    void retainsOnlyViewsThatFitTheReturnUrl() {
        var cell = cell();
        String view = """
                {"version":1,"density":"compact","wrap":false,"columns":[{"kind":"message"},
                {"kind":"field","scope":"resource","path":["zone"]}]}
                """;
        query(cell).put("logView", view.replace("zone", "\ud800"));
        rejects(cell);
        query(cell).put("logView", view + " ".repeat(2100));
        rejects(cell);
    }

    @Test
    void retainsRankedSubqueriesAndTimeseriesQuerySets() {
        var cell = cell();
        var query = query(cell);
        query.put("logSubquery", """
                {"version":1,"mainField":"attribute:order","operator":"in",
                "child":{"field":"attribute:order","searchSyntax":"structured-v1","search":"failed"},
                "rank":{"direction":"bottom","limit":10,"measure":{"function":"count_all"}}}
                """);
        roundTrip(cell);
        query.remove("logSubquery");
        query.put("logAnalysis", """
                {"version":1,"representation":"timeseries","limit":20,"minCount":1,"order":"count-desc",
                "querySet":{"version":2,"nextSourceOrdinal":2,"nextFormulaSeq":2,
                "queries":[{"refId":"a","alias":"Orders","visible":true,"search":"failed","analysis":{
                "limit":5,"order":"count-desc","minCount":1}}],"formulas":[{
                "refId":"f1","alias":"Twice","visible":true,"expression":"a*2"}]}}
                """);
        roundTrip(cell);
        query.put("logAnalysis", query.get("logAnalysis").stringValue().replace("\"timeseries\"", "\"table\""));
        rejects(cell);
    }

    private static ObjectNode cell() {
        return (ObjectNode) ExploreEvidenceDocument.JSON.readTree(CELL);
    }

    private static ObjectNode query(ObjectNode cell) {
        return (ObjectNode) cell.get("query");
    }

    private static void roundTrip(ObjectNode cell) {
        assertEquals(cell.toString(), LogFindingDocument.encode(cell));
    }

    private static void rejects(ObjectNode cell) {
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> LogFindingDocument.encode(cell)).getStatusCode().value());
    }
}
