/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.setup.workflow;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.hertzbeat.manager.setup.api.SetupApiContract.MetadataDatabaseKind;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.type.filter.AnnotationTypeFilter;

/** Static schema contract for provisioning an empty external metadata database. */
class TargetSchemaBaselineResourceTest {

    private static final Pattern CREATE_TABLE = Pattern.compile(
            "(?im)^\\s*create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?([a-z][a-z0-9_]*)\\s*\\(");
    private static final Set<String> MAPPED_TABLES = Set.of(
            "hzb_account",
            "hzb_agent_run",
            "hzb_agent_permission_state",
            "hzb_agent_permission_audit",
            "hzb_website_batch_item",
            "hzb_agent_schedule",
            "hzb_agent_session",
            "hzb_agent_tool_call",
            "hzb_agent_transcript_entry",
            "hzb_ai_conversation",
            "hzb_ai_message",
            "hzb_alert_analysis_policy",
            "hzb_alert_define",
            "hzb_alert_define_monitor_bind",
            "hzb_alert_group",
            "hzb_alert_group_converge",
            "hzb_alert_inhibit",
            "hzb_alert_integration_verification",
            "hzb_alert_silence",
            "hzb_alert_single",
            "hzb_auth_token",
            "browser_inspection_plan",
            "browser_inspection_plan_run",
            "hzb_bulletin",
            "hzb_collector",
            "hzb_collector_monitor_bind",
            "hzb_config",
            "hzb_define",
            "hzb_entity",
            "hzb_entity_definition_activity",
            "hzb_entity_governance_state",
            "hzb_entity_identity",
            "hzb_entity_monitor_bind",
            "hzb_entity_relation",
            "hzb_grafana_dashboard",
            "hzb_history",
            "hzb_installation",
            "hzb_metrics_favorite",
            "hzb_monitor",
            "hzb_monitor_bind",
            "hzb_monitor_metric_layout",
            "hzb_notice_receiver",
            "hzb_notice_rule",
            "hzb_notice_template",
            "hzb_param",
            "hzb_param_define",
            "hzb_plugin_item",
            "hzb_plugin_metadata",
            "hzb_plugin_param",
            "hzb_push_metrics",
            "hzb_signal_dashboard",
            "hzb_signal_dashboard_panel_draft",
            "hzb_signal_saved_view",
            "hzb_sop_schedule",
            "hzb_status_page_component",
            "hzb_status_page_history",
            "hzb_status_page_incident",
            "hzb_status_page_incident_component_bind",
            "hzb_status_page_incident_content",
            "hzb_status_page_org",
            "hzb_tag");
    private static final Set<String> MODEL_PROFILE_TABLES = Set.of(
            "hzb_model_profile",
            "hzb_model_profile_revision",
            "hzb_model_credential_revision");

    @ParameterizedTest
    @ValueSource(strings = {"h2", "mysql", "postgresql"})
    void savedViewsHavePersistentRevisionInVersionedSchema(String database) throws IOException {
        String path = "db/migration/" + database + "/V200__create_entity_foundation.sql";
        try (InputStream resource = getClass().getClassLoader().getResourceAsStream(path)) {
            assertThat(resource).isNotNull();
            String sql = new String(resource.readAllBytes(), StandardCharsets.UTF_8);
            String table = sql.substring(sql.indexOf("hzb_signal_saved_view ("));
            assertThat(table.substring(0, table.indexOf(';'))).contains("revision BIGINT NOT NULL DEFAULT 0");
        }
    }

    @Test
    void tableInventoryIncludesEveryCurrentJpaEntity() throws ClassNotFoundException {
        var scanner = new ClassPathScanningCandidateComponentProvider(false);
        scanner.addIncludeFilter(new AnnotationTypeFilter(Entity.class));
        Set<String> actual = new HashSet<>();
        for (var candidate : scanner.findCandidateComponents("org.apache.hertzbeat")) {
            Table table = Class.forName(candidate.getBeanClassName()).getAnnotation(Table.class);
            assertThat(table).as(candidate.getBeanClassName()).isNotNull();
            actual.add(table.name().toLowerCase(Locale.ROOT));
        }
        assertThat(actual).containsExactlyInAnyOrderElementsOf(baselineTables());
    }

    @ParameterizedTest
    @ValueSource(strings = {"mysql", "postgresql"})
    void currentBaselineDeclaresMappedAndInspectionTables(String vendor) throws IOException {
        String resource = "db/migration/" + vendor + "/B200__current_schema.sql";
        try (InputStream input = getClass().getClassLoader().getResourceAsStream(resource)) {
            assertThat(input).as(resource).isNotNull();
            String sql = new String(input.readAllBytes(), StandardCharsets.UTF_8);
            assertThat(createdTables(sql)).containsExactlyInAnyOrderElementsOf(currentTables());
            String conversation = sql.substring(sql.indexOf("create table hzb_ai_conversation ("));
            assertThat(conversation.substring(0, conversation.indexOf(';'))).contains("security_data varchar(255)");
            String receiver = sql.substring(sql.indexOf("create table hzb_notice_receiver ("));
            assertThat(receiver.substring(0, receiver.indexOf(';'))).contains("ntfy_server_url varchar(300)",
                    "ntfy_token varchar(300)", "ntfy_topic varchar(300)", "wpush_channel varchar(64)",
                    "wpush_token varchar(300)", "wpush_topic_code varchar(300)", "teams_web_hook_url varchar(1000)");
        }
        MetadataDatabaseKind kind = vendor.equals("mysql")
                ? MetadataDatabaseKind.MYSQL : MetadataDatabaseKind.POSTGRESQL;
        TargetSchemaBaseline baseline = TargetSchemaBaseline.load(kind);
        assertThat(baseline.expectedTables())
                .containsExactlyInAnyOrderElementsOf(currentTables());
        assertThat(TargetSchemaBaseline.VERSION).isEqualTo("200");
        assertThat(TargetSchemaBaseline.SCRIPT).isEqualTo("B200__current_schema.sql");
        assertThat(TargetSchemaBaseline.DESCRIPTION).isEqualTo("current schema");
    }

    @ParameterizedTest
    @ValueSource(strings = {"h2", "mysql", "postgresql"})
    void versionedUpgradeDeclaresBaseModelProfileIntegrity(String vendor) throws IOException {
        assertModelProfileSchema("db/migration/" + vendor + "/V200__create_entity_foundation.sql");
    }

    @ParameterizedTest
    @ValueSource(strings = {"mysql", "postgresql"})
    void currentBaselineDeclaresBaseModelProfileIntegrity(String vendor) throws IOException {
        assertModelProfileSchema("db/migration/" + vendor + "/B200__current_schema.sql");
    }

    @ParameterizedTest
    @ValueSource(strings = {"mysql", "postgresql"})
    void historicalFixtureDeclaresImmutableV159Provenance(String vendor) throws IOException {
        String resource = "db/historical/" + vendor + "/V159__schema.sql";
        try (InputStream input = getClass().getClassLoader().getResourceAsStream(resource)) {
            assertThat(input).as(resource).isNotNull();
            String sql = new String(input.readAllBytes(), StandardCharsets.UTF_8);
            assertThat(sql)
                    .contains("Immutable V159 schema fixture for migration-chain tests.")
                    .contains("Do not derive this fixture from the current baseline or later migrations.")
                    .doesNotContain("current schema baseline", "Future versioned migrations start");
        }
    }

    private static Set<String> createdTables(String sql) {
        Matcher matcher = CREATE_TABLE.matcher(sql.toLowerCase(Locale.ROOT));
        Set<String> tables = new HashSet<>();
        while (matcher.find()) {
            tables.add(matcher.group(1));
        }
        return Set.copyOf(tables);
    }

    static Set<String> currentTables() {
        Set<String> tables = new HashSet<>(MAPPED_TABLES);
        tables.addAll(MODEL_PROFILE_TABLES);
        tables.addAll(Set.of(
                "hzb_model_verification",
                "hzb_inspection_action",
                "hzb_inspection_checkpoint_create",
                "hzb_inspection_editor_checkpoint",
                "hzb_inspection_schedule",
                "hzb_inspection_schedule_occurrence",
                "hzb_inspection_workflow",
                "hzb_inspection_workflow_event",
                "hzb_inspection_workflow_run",
                "hzb_inspection_workflow_version",
                "hzb_shared_variable",
                "hzb_shared_variable_revision",
                "browser_inspection_run",
                "hzb_browser_domain_policy",
                "hzb_browser_session",
                "hzb_browser_session_audit",
                "hzb_browser_target_policy",
                "hzb_credential_target_binding",
                "hzb_managed_credential",
                "hzb_managed_credential_audit",
                "hzb_managed_credential_revision"));
        return Set.copyOf(tables);
    }

    static Set<String> mappedTables() {
        return MAPPED_TABLES;
    }

    static Set<String> baselineTables() {
        Set<String> tables = new HashSet<>(MAPPED_TABLES);
        tables.addAll(MODEL_PROFILE_TABLES);
        return Set.copyOf(tables);
    }

    private void assertModelProfileSchema(String resource) throws IOException {
        try (InputStream input = getClass().getClassLoader().getResourceAsStream(resource)) {
            assertThat(input).as(resource).isNotNull();
            String sql = new String(input.readAllBytes(), StandardCharsets.UTF_8).toLowerCase(Locale.ROOT);
            String profile = tableBody(sql, "hzb_model_profile");
            assertThat(profile)
                    .contains("id varchar(36) primary key", "name varchar(100) not null",
                            "current_version int not null", "row_version bigint");
            String credential = tableBody(sql, "hzb_model_credential_revision");
            assertThat(credential)
                    .contains("id varchar(36) primary key", "encrypted_value text not null", "revoked_at bigint");
            String revision = tableBody(sql, "hzb_model_profile_revision");
            assertThat(revision)
                    .contains("profile_id varchar(36) not null", "revision_number int not null",
                            "credential_ref varchar(36)",
                            "constraint uk_model_profile_revision unique (profile_id, revision_number)",
                            "constraint fk_model_profile_revision foreign key (profile_id) "
                                    + "references hzb_model_profile(id)",
                            "constraint fk_model_credential_revision foreign key (credential_ref) "
                                    + "references hzb_model_credential_revision(id)")
                    .doesNotContain("iam_owner", "iam_workspace", "chatgpt", "inspection");
        }
    }

    private static String tableBody(String sql, String table) {
        String marker = "create table if not exists " + table + " (";
        int start = sql.indexOf(marker);
        assertThat(start).as(table).isNotNegative();
        return sql.substring(start + marker.length(), sql.indexOf(';', start));
    }
}
