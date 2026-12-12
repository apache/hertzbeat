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

package org.apache.hertzbeat.manager.inspection;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import com.google.gson.JsonObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;

class InspectionActionStoreTest {
    @TempDir Path home;

    @Test void filtersRecordedTextWithoutChangingTransientOutputsOrRewritingOldRows() {
        var sql = new JdbcTemplate(PublicB200Schema.fresh("receipt_text"));
        var store = new InspectionActionStore(sql, home);
        String run = UUID.randomUUID().toString();
        var detail = com.google.gson.JsonParser.parseString("""
                {"browser":{"steps":[{"extractedText":"pwd=RECEIPT_SAMPLE"},{"extractedText":"Order ready"}]},
                 "outputs":{"text":"Bearer RECEIPT_SAMPLE","accessToken":"RECEIPT_SAMPLE","passed":true}}
                """).getAsJsonObject();
        assertTrue(store.claim(run, "check", "check", "browserCheck"));
        store.finish(run, "check", "COMPLETED", detail);
        String select = "select detail_json from hzb_inspection_action where run_id=?";
        assertFalse(sql.queryForObject(select, String.class, run).contains("RECEIPT_SAMPLE"));
        assertTrue(detail.toString().contains("RECEIPT_SAMPLE"));
        sql.update("update hzb_inspection_action set detail_json=? where run_id=?", detail.toString(), run);
        var visible = store.list(run).getFirst().detailJson();
        assertFalse(visible.contains("RECEIPT_SAMPLE"));
        assertTrue(visible.contains("Order ready"));
        assertTrue(visible.contains("\"passed\":true"));
        assertEquals(detail.toString(), sql.queryForObject(select, String.class, run));
    }

    @Test void receiptsPreventReplayAndFilesAreBoundToTheirRun() throws Exception {
        var source = PublicB200Schema.fresh("actions");
        var store = new InspectionActionStore(new JdbcTemplate(source), home);
        String run = UUID.randomUUID().toString();
        assertTrue(store.claim(run, "node-run", "report", "report"));
        assertFalse(store.claim(run, "node-run", "report", "report"));
        String artifact = store.write(run, "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8), "json");
        assertEquals("{}", Files.readString(store.read(run, artifact)));
        assertThrows(java.io.IOException.class, () -> store.read(UUID.randomUUID().toString(), artifact));
        assertThrows(java.io.IOException.class, () -> store.read(run, "../" + artifact));
        assertThrows(java.io.IOException.class, () -> store.write(run, new byte[512 * 1024 + 1], "json"));
        String screenshot = store.write(run, new byte[700 * 1024], "png");
        assertEquals(700 * 1024, Files.size(store.read(run, screenshot)));
        assertThrows(java.io.IOException.class, () -> store.write(run, new byte[2 * 1024 * 1024 + 1], "png"));
        JsonObject detail = new JsonObject();
        detail.addProperty("artifactRef", artifact);
        store.finish(run, "node-run", "COMPLETED", detail);
        store.finish(run, "node-run", "FAILED", new JsonObject());
        assertEquals("COMPLETED", store.list(run).getFirst().state());
        assertTrue(store.list(run).getFirst().detailJson().contains(artifact));
        assertTrue(store.claim(run, "uncertain-mail", "mail", "mail"));
        var provenance = new JsonObject();
        provenance.addProperty("invocationId", "child-one");
        provenance.addProperty("parentInvocationId", "root-one");
        provenance.addProperty("executionScopeId", "child:one");
        assertTrue(store.claim(run, "interrupted-child", "check", "browserCheck", provenance));
        store.recoverInterrupted();
        var interrupted = store.list(run).stream().filter(row -> row.nodeRunId().equals("interrupted-child")).findFirst().orElseThrow();
        assertEquals("UNKNOWN", interrupted.state());
        assertEquals(provenance.toString(), interrupted.detailJson());
        assertEquals("UNKNOWN", store.list(run).stream().filter(item -> item.nodeRunId().equals("uncertain-mail")).findFirst().orElseThrow().state());
        assertFalse(store.claim(run, "uncertain-mail", "mail", "mail"));
        store.finish(run, "uncertain-mail", "COMPLETED", new JsonObject());
        assertEquals("UNKNOWN", store.list(run).stream().filter(item -> item.nodeRunId().equals("uncertain-mail")).findFirst().orElseThrow().state());
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"CANCELLED", "TIMED_OUT"})
    void settlePreservesKnownRootTerminationWithoutInventingChildOrMailOutcomes(String status) {
        var source = PublicB200Schema.fresh("settle");
        var store = new InspectionActionStore(new JdbcTemplate(source), home);
        String run = UUID.randomUUID().toString();
        var root = lifecycle("root", "", "root", "root");
        store.claim(run, "invocation-root", "", "control", root);
        store.claim(run, "invocation-child", "call", "control", lifecycle("child", "root", "child:one", "hb.call"));
        store.claim(run, "invocation-done", "call", "control", lifecycle("done", "root", "child:two", "hb.call"));
        store.finish(run, "invocation-done", "COMPLETED", lifecycle("done", "root", "child:two", "hb.call"));
        store.claim(run, "mail", "mail", "mail");
        store.claim(run, "forged-name", "", "control", root);
        store.settle(run, status);
        store.settle(run);
        var receipts = store.list(run).stream().collect(java.util.stream.Collectors.toMap(InspectionActionStore.Receipt::nodeRunId, row -> row));
        assertEquals(status, receipts.get("invocation-root").state());
        assertEquals(status, com.google.gson.JsonParser.parseString(receipts.get("invocation-root").detailJson())
                .getAsJsonObject().get("outcome").getAsString());
        assertEquals("UNKNOWN", receipts.get("invocation-child").state());
        assertEquals("COMPLETED", receipts.get("invocation-done").state());
        assertEquals("UNKNOWN", receipts.get("mail").state());
        assertEquals("UNKNOWN", receipts.get("forged-name").state());
    }

    private static JsonObject lifecycle(String id, String parent, String scope, String callType) {
        var detail = new JsonObject();
        detail.addProperty("invocationId", id);
        detail.addProperty("parentInvocationId", parent);
        detail.addProperty("executionScopeId", scope);
        detail.addProperty("callType", callType);
        detail.addProperty("callerNodeId", parent.isEmpty() ? "" : "call");
        return detail;
    }
}
