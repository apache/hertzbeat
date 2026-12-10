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

package org.apache.hertzbeat.manager.setup.workflow;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Types;
import org.flywaydb.core.Flyway;

/** Reusable proof against disposable databases only; never called by application code. */
final class AgentWorkflowUpgradeProof {
    private AgentWorkflowUpgradeProof() { }

    static void verify(String url, String user, String password, String vendor) throws Exception {
        verify(url, user, password, vendor, false);
    }

    static void verify(String url, String user, String password, String vendor,
                       boolean autoUpdatedConversation) throws Exception {
        HistoricalMetadataSchema.rebuild(url, user, password, vendor, "190");
        try (var connection = DriverManager.getConnection(url, user, password); var statement = connection.createStatement()) {
            if (autoUpdatedConversation) {
                statement.execute("ALTER TABLE hzb_ai_conversation ADD COLUMN security_data VARCHAR(255)");
            }
            statement.execute("INSERT INTO hzb_ai_conversation(title) VALUES('synthetic-conversation')");
            if (autoUpdatedConversation) {
                statement.execute("UPDATE hzb_ai_conversation SET security_data='synthetic-encrypted-fixture'");
            }
            if ("h2".equals(vendor)) {
                statement.execute("INSERT INTO hzb_ai_message(conversation_id,role,content) "
                        + "SELECT id,'user','synthetic-message-content' FROM hzb_ai_conversation");
            }
            statement.execute("INSERT INTO hzb_config(type,content) VALUES('agent-fixture','synthetic')");
        }
        Flyway current = Flyway.configure().dataSource(url, user, password)
                .locations("classpath:db/migration/" + vendor).cleanDisabled(false).load();
        try {
            assertThat(current.info().pending()).extracting(info -> info.getVersion().getVersion()).containsExactly("200");
            assertThat(current.migrate().migrationsExecuted).isEqualTo(1);
            current.validate();
            assertThat(current.migrate().migrationsExecuted).isZero();
            try (var connection = DriverManager.getConnection(url, user, password); var statement = connection.createStatement()) {
                try (var row = statement.executeQuery("SELECT content FROM hzb_config WHERE type='agent-fixture'")) {
                    assertThat(row.next()).isTrue();
                    assertThat(row.getString(1)).isEqualTo("synthetic");
                }
                statement.execute("INSERT INTO hzb_agent_run(run_uid,session_id,message_id,entry_type,status) "
                        + "VALUES('root-run',1,'root-message','USER_INPUT','FAILED')");
                try (var row = statement.executeQuery("SELECT batch_root_run_uid FROM hzb_agent_run WHERE run_uid='root-run'")) {
                    assertThat(row.next()).isTrue();
                    assertThat(row.getString(1)).isNull();
                }
                try (var row = statement.executeQuery("SELECT title,security_data FROM hzb_ai_conversation")) {
                    assertThat(row.next()).isTrue();
                    assertThat(row.getString(1)).isEqualTo("synthetic-conversation");
                    assertThat(row.getString(2)).isEqualTo(autoUpdatedConversation ? "synthetic-encrypted-fixture" : null);
                }
                if ("h2".equals(vendor)) {
                    try (var row = statement.executeQuery("SELECT content FROM hzb_ai_message")) {
                        assertThat(row.next()).isTrue();
                        assertThat(row.getString(1)).isEqualTo("synthetic-message-content");
                    }
                }
                for (String table : new String[]{"hzb_agent_permission_state", "hzb_agent_permission_audit", "hzb_website_batch_item"}) {
                    try (var count = statement.executeQuery("SELECT COUNT(*) FROM " + table)) {
                        assertThat(count.next()).isTrue();
                        assertThat(count.getInt(1)).isZero();
                    }
                }
                statement.execute("INSERT INTO hzb_agent_run(run_uid,session_id,message_id,entry_type,status,"
                        + "batch_root_run_uid,batch_parent_run_uid,batch_segment) "
                        + "VALUES('child',1,'child-message','USER_INPUT','FAILED','root-run','root-run',1)");
                assertThatThrownBy(() -> statement.execute("INSERT INTO hzb_agent_run(run_uid,session_id,message_id,"
                        + "entry_type,status,batch_root_run_uid,batch_parent_run_uid,batch_segment) "
                        + "VALUES('duplicate',1,'different-message','USER_INPUT','FAILED','root-run','root-run',2)"))
                        .isInstanceOf(SQLException.class);
            }
            verifyReceiptRollback(url, user, password);
            verifyMappings(url, user, password, "h2".equals(vendor) ? "org.hibernate.dialect.H2Dialect"
                    : "mysql".equals(vendor) ? "org.hibernate.dialect.MySQLDialect" : "org.hibernate.dialect.PostgreSQLDialect",
                    "h2".equals(vendor));
        } finally {
            current.clean();
        }
    }

    static void verifyMappings(String url, String user, String password, String dialect) throws Exception {
        verifyMappings(url, user, password, dialect, false);
    }

    private static void verifyMappings(String url, String user, String password, String dialect,
                                       boolean releasedH2Upgrade) throws Exception {
        var registry = new org.hibernate.boot.registry.StandardServiceRegistryBuilder()
                .applySetting("jakarta.persistence.jdbc.url", url)
                .applySetting("jakarta.persistence.jdbc.user", user)
                .applySetting("jakarta.persistence.jdbc.password", password)
                .applySetting("hibernate.dialect", dialect)
                .applySetting("hibernate.physical_naming_strategy",
                        "org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy")
                .applySetting("hibernate.hbm2ddl.auto", "validate").build();
        try {
            var sources = new org.hibernate.boot.MetadataSources(registry);
            var scanner = new org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider(false);
            scanner.addIncludeFilter(new org.springframework.core.type.filter.AnnotationTypeFilter(jakarta.persistence.Entity.class));
            for (var candidate : scanner.findCandidateComponents("org.apache.hertzbeat")) {
                sources.addAnnotatedClass(Class.forName(candidate.getBeanClassName()));
            }
            var metadata = sources.buildMetadata();
            java.util.Set<String> actualColumns = new java.util.HashSet<>();
            try (var connection = DriverManager.getConnection(url, user, password);
                    var columns = connection.getMetaData().getColumns(connection.getCatalog(), null, "%", "%")) {
                while (columns.next()) {
                    actualColumns.add((columns.getString("TABLE_NAME") + "." + columns.getString("COLUMN_NAME"))
                            .toLowerCase(java.util.Locale.ROOT));
                }
            }
            java.util.List<String> missingColumns = new java.util.ArrayList<>();
            for (var namespace : metadata.getDatabase().getNamespaces()) {
                for (var table : namespace.getTables()) {
                    for (var column : table.getColumns()) {
                        String name = (table.getName() + "." + column.getName()).toLowerCase(java.util.Locale.ROOT);
                        if (!actualColumns.contains(name)) missingColumns.add(name);
                    }
                }
            }
            assertThat(missingColumns).as("All current mapped columns must exist before type validation").isEmpty();
            if (releasedH2Upgrade) {
                // V190 deliberately widened expr to CLOB. Do not shrink it merely to pass
                // the fresh-install TEXT mapping validator. Verify the released type explicitly.
                try (var connection = DriverManager.getConnection(url, user, password);
                        var columns = connection.getMetaData().getColumns(null, "PUBLIC", "HZB_ALERT_DEFINE", "EXPR")) {
                    assertThat(columns.next()).isTrue();
                    assertThat(columns.getInt("DATA_TYPE")).isEqualTo(Types.CLOB);
                }
                return;
            }
            try (var factory = metadata.buildSessionFactory()) {
                assertThat(factory.getMetamodel().getEntities())
                        .hasSize(TargetSchemaBaselineResourceTest.baselineTables().size());
            }
        } finally {
            org.hibernate.boot.registry.StandardServiceRegistryBuilder.destroy(registry);
        }
    }

    private static void verifyReceiptRollback(String url, String user, String password) throws Exception {
        try (var connection = DriverManager.getConnection(url, user, password)) {
            connection.setAutoCommit(false);
            try (var insert = connection.prepareStatement(
                    "INSERT INTO hzb_website_batch_item(id,input_hash,state,monitor_id,reason,version) VALUES(?,?,?,?,?,?)")) {
                insert.setString(1, "synthetic-receipt");
                insert.setString(2, "a".repeat(64));
                insert.setString(3, "VERIFIED");
                insert.setLong(4, 123L);
                insert.setString(5, "NATIVE_CREATE_READBACK");
                insert.setLong(6, 0L);
                assertThat(insert.executeUpdate()).isEqualTo(1);
            }
            connection.rollback();
        }
        try (var connection = DriverManager.getConnection(url, user, password);
                var statement = connection.createStatement();
                var row = statement.executeQuery("SELECT COUNT(*) FROM hzb_website_batch_item")) {
            assertThat(row.next()).isTrue();
            assertThat(row.getLong(1)).isZero();
        }
    }
}
