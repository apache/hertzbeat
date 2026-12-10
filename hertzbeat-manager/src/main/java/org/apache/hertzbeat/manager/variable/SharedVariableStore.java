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

package org.apache.hertzbeat.manager.variable;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Versioned public literals. Credentials and model connections are not variables. */
@Service
public class SharedVariableStore {
    private final JdbcTemplate sql;
    private final TransactionTemplate transactions;

    public SharedVariableStore(JdbcTemplate sql, TransactionTemplate transactions) {
        this.sql = sql;
        this.transactions = transactions;
    }

    public List<View> list() {
        return sql.query("select r.* from hzb_shared_variable v join hzb_shared_variable_revision r on r.variable_id=v.id "
                        + "and r.version=v.current_version order by r.name limit 500",
                (row, index) -> new View(row.getString("variable_id"), row.getInt("version"), row.getString("name"), row.getString("value_type"),
                        row.getString("value_json"), row.getLong("created_at")));
    }

    public View save(String id, Write write) {
        if (write == null || !nameValid(write.name()) || write.expectedVersion() < 0 || write.expectedVersion() > 999_999) throw invalid("INVALID_SHARED_VARIABLE");
        JsonElement value = value(write.type(), write.valueJson());
        return transactions.execute(status -> {
            String uid = id == null ? UUID.randomUUID().toString() : uuid(id);
            int version = write.expectedVersion() + 1;
            if (id == null) {
                if (write.expectedVersion() != 0) throw invalid("SHARED_VARIABLE_CONFLICT");
                sql.update("insert into hzb_shared_variable(id,current_version) values(?,1)", uid);
            } else if (sql.update("update hzb_shared_variable set current_version=current_version+1 where id=? and current_version=?", uid, write.expectedVersion()) != 1) {
                throw invalid("SHARED_VARIABLE_CONFLICT");
            }
            long now = System.currentTimeMillis();
            sql.update("insert into hzb_shared_variable_revision(reference,variable_id,version,name,value_type,value_json,created_at) values(?,?,?,?,?,?,?)",
                    reference(uid, version), uid, version, write.name(), write.type(), value.toString(), now);
            return new View(uid, version, write.name(), write.type(), value.toString(), now);
        });
    }

    public View revision(String reference) {
        if (reference == null || !reference.matches("var:[a-f0-9-]{36}@[1-9][0-9]{0,6}")) throw invalid("INVALID_SHARED_VARIABLE");
        return sql.query("select * from hzb_shared_variable_revision where reference=?", (row, index) ->
                new View(row.getString("variable_id"), row.getInt("version"), row.getString("name"), row.getString("value_type"), row.getString("value_json"), row.getLong("created_at")), reference)
                .stream().findFirst().orElseThrow(() -> invalid("SHARED_VARIABLE_NOT_FOUND"));
    }

    /** Materializes explicitly selected immutable revisions before the workflow is persisted. */
    public void bind(JsonObject definition) {
        try { bindDefinition(definition); }
        catch (VariableException known) { throw known; }
        catch (RuntimeException invalid) { throw invalid("INVALID_SHARED_VARIABLE"); }
    }

    private void bindDefinition(JsonObject definition) {
        JsonObject graph = definition.getAsJsonObject("graph");
        if (graph == null || !graph.has("editorWorkflow")) return;
        JsonObject editor = graph.getAsJsonObject("editorWorkflow");
        if (!editor.has("sharedVariables")) return;
        JsonObject references = editor.getAsJsonObject("sharedVariables");
        if (references.size() > 16) throw invalid("INVALID_SHARED_VARIABLE");
        for (var entry : references.entrySet()) {
            if (!nameValid(entry.getKey())) throw invalid("INVALID_SHARED_VARIABLE");
            View selected = revision(entry.getValue().getAsString());
            JsonElement literal = value(selected.type(), selected.valueJson());
            graph.getAsJsonObject("defaultInputs").add(entry.getKey(), literal.deepCopy());
            editor.getAsJsonObject("variables").add(entry.getKey(), literal.deepCopy());
            JsonObject schema = definition.getAsJsonObject("inputSchema").getAsJsonObject("properties").getAsJsonObject(entry.getKey());
            if (schema == null) throw invalid("INVALID_SHARED_VARIABLE");
            schema.addProperty("type", switch (selected.type()) {
                case "NUMBER" -> "number";
                case "BOOLEAN" -> "boolean";
                default -> "string";
            });
        }
    }

    private static JsonElement value(String type, String json) {
        try {
            if (json == null || json.length() > 2048) throw invalid("INVALID_SHARED_VARIABLE");
            JsonElement value = JsonParser.parseString(json);
            if (!value.isJsonPrimitive()) throw invalid("INVALID_SHARED_VARIABLE");
            var primitive = value.getAsJsonPrimitive();
            boolean valid = switch (type) {
                case "TEXT" -> primitive.isString() && primitive.getAsString().length() <= 500;
                case "NUMBER" -> primitive.isNumber() && Double.isFinite(primitive.getAsDouble()) && Math.abs(primitive.getAsDouble()) <= 1_000_000_000_000D;
                case "BOOLEAN" -> primitive.isBoolean();
                default -> false;
            };
            if (!valid || primitive.getAsString().matches("(?s).*cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}.*")) throw invalid("INVALID_SHARED_VARIABLE");
            return value;
        } catch (RuntimeException failure) { throw invalid("INVALID_SHARED_VARIABLE"); }
    }

    private static boolean nameValid(String name) {
        return name != null && name.matches("[A-Za-z][A-Za-z0-9_]{0,31}")
                && !name.toLowerCase(java.util.Locale.ROOT).matches(".*(password|username|secret|token|apikey|credential|cookie|authorization|storagestate).*");
    }

    private static String uuid(String id) {
        if (!id.matches("[a-f0-9-]{36}")) throw invalid("INVALID_SHARED_VARIABLE");
        return id;
    }

    private static String reference(String id, int version) { return "var:" + id + "@" + version; }

    private static VariableException invalid(String code) { return new VariableException(code); }

    /** Public literal input. */
    public record Write(String name, String type, String valueJson, int expectedVersion) { }

    /** Public immutable variable revision. */
    public record View(String id, int version, String name, String type, String valueJson, long updatedAt) {
        @JsonProperty("reference")
        public String reference() { return SharedVariableStore.reference(id, version); }
    }

    /** Stable public validation code. */
    public static class VariableException extends RuntimeException { public VariableException(String code) { super(code); } }
}
