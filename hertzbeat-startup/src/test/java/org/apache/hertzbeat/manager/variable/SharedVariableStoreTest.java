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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.google.gson.JsonParser;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class SharedVariableStoreTest {

    @Test
    void retainsTypedVersionsAndRejectsStaleAndSensitiveValues() {
        var source = PublicB200Schema.fresh("variables");
        var sql = new JdbcTemplate(source);
        var store = new SharedVariableStore(
                sql, new TransactionTemplate(new DataSourceTransactionManager(source)));

        var first = store.save(null, new SharedVariableStore.Write("threshold", "NUMBER", "42", 0));
        var second = store.save(first.id(), new SharedVariableStore.Write("threshold", "NUMBER", "43", 1));

        assertEquals("42", store.revision(first.reference()).valueJson());
        assertEquals("43", store.list().getFirst().valueJson());
        var conflict = assertThrows(SharedVariableStore.VariableException.class,
                () -> store.save(first.id(), new SharedVariableStore.Write("threshold", "NUMBER", "1", 1)));
        assertEquals("SHARED_VARIABLE_CONFLICT", conflict.getMessage());
        assertEquals(2, sql.queryForObject(
                "select current_version from hzb_shared_variable where id=?", Integer.class, first.id()));

        var graph = JsonParser.parseString("{\"inputSchema\":{\"properties\":{\"threshold\":{\"type\":\"string\"}}},"
                + "\"graph\":{\"defaultInputs\":{},\"editorWorkflow\":{\"variables\":{},\"sharedVariables\":{"
                + "\"threshold\":\"" + first.reference() + "\"}}}}").getAsJsonObject();
        store.bind(graph);
        assertEquals(42, graph.getAsJsonObject("graph").getAsJsonObject("defaultInputs")
                .get("threshold").getAsInt());
        assertEquals("number", graph.getAsJsonObject("inputSchema").getAsJsonObject("properties")
                .getAsJsonObject("threshold").get("type").getAsString());

        assertInvalid(store, "password", "TEXT", "\"synthetic\"");
        assertInvalid(store, "reference", "TEXT", "\"cred:00000000-0000-4000-8000-000000000001@1\"");
        assertInvalid(store, "flag", "BOOLEAN", "\"true\"");
        assertEquals("true", store.save(null,
                new SharedVariableStore.Write("flag", "BOOLEAN", "true", 0)).valueJson());
        assertEquals(second.version(), store.list().stream()
                .filter(value -> value.id().equals(first.id())).findFirst().orElseThrow().version());
    }

    @Test
    void rollsBackParentVersionWhenRevisionInsertFails() {
        var source = PublicB200Schema.fresh("variable-rollback");
        var sql = new JdbcTemplate(source);
        var store = new SharedVariableStore(
                sql, new TransactionTemplate(new DataSourceTransactionManager(source)));

        var first = store.save(null, new SharedVariableStore.Write("threshold", "NUMBER", "42", 0));
        sql.update("insert into hzb_shared_variable_revision"
                        + "(reference,variable_id,version,name,value_type,value_json,created_at) "
                        + "values(?,?,?,?,?,?,?)",
                "var:" + first.id() + "@2", first.id(), 2, "threshold", "NUMBER", "43", 1L);

        assertThrows(DataIntegrityViolationException.class,
                () -> store.save(first.id(), new SharedVariableStore.Write("threshold", "NUMBER", "99", 1)));

        assertEquals(1, sql.queryForObject(
                "select current_version from hzb_shared_variable where id=?", Integer.class, first.id()));
        assertEquals(1, sql.queryForObject(
                "select count(*) from hzb_shared_variable_revision where variable_id=? and version=2",
                Integer.class, first.id()));
        assertEquals("42", store.revision(first.reference()).valueJson());
    }

    private static void assertInvalid(
            SharedVariableStore store, String name, String type, String valueJson) {
        var failure = assertThrows(SharedVariableStore.VariableException.class,
                () -> store.save(null, new SharedVariableStore.Write(name, type, valueJson, 0)));
        assertEquals("INVALID_SHARED_VARIABLE", failure.getMessage());
    }
}
