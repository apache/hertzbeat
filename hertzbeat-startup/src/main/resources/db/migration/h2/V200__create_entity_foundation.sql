-- Licensed to the Apache Software Foundation (ASF) under one
-- or more contributor license agreements.  See the NOTICE file
-- distributed with this work for additional information
-- regarding copyright ownership.  The ASF licenses this file
-- to you under the Apache License, Version 2.0 (the
-- "License"); you may not use this file except in compliance
-- with the License.  You may obtain a copy of the License at
--
--   http://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing,
-- software distributed under the License is distributed on an
-- "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
-- KIND, either express or implied.  See the License for the
-- specific language governing permissions and limitations
-- under the License.

CREATE TABLE IF NOT EXISTS hzb_entity (
    id BIGINT PRIMARY KEY,
    entity_type VARCHAR(32) NOT NULL,
    name VARCHAR(128) NOT NULL,
    display_name VARCHAR(128),
    sub_type VARCHAR(128),
    namespace VARCHAR(128),
    environment VARCHAR(128),
    status VARCHAR(32) NOT NULL,
    criticality VARCHAR(32),
    owner VARCHAR(128),
    additional_owners TEXT,
    runbook VARCHAR(512),
    lifecycle VARCHAR(64),
    tier VARCHAR(64),
    system_name VARCHAR(128),
    component_of CLOB,
    components CLOB,
    implemented_by TEXT,
    api_interface TEXT,
    inherit_from VARCHAR(255),
    languages CLOB,
    links TEXT,
    contacts TEXT,
    integrations CLOB,
    extensions CLOB,
    hertzbeat CLOB,
    source VARCHAR(32) NOT NULL,
    description VARCHAR(512),
    labels VARCHAR(4096),
    tags CLOB,
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_type ON hzb_entity(entity_type);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_status ON hzb_entity(status);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_name ON hzb_entity(name);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_owner ON hzb_entity(owner);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_workspace ON hzb_entity(workspace_id);

CREATE TABLE IF NOT EXISTS hzb_entity_identity (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_id BIGINT NOT NULL,
    identity_type VARCHAR(32) NOT NULL,
    identity_key VARCHAR(128) NOT NULL,
    identity_value VARCHAR(512) NOT NULL,
    normalized_value VARCHAR(512) NOT NULL,
    priority INT NOT NULL DEFAULT 40,
    primary_identity BOOLEAN NOT NULL DEFAULT FALSE,
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_entity_identity ON hzb_entity_identity(entity_id, identity_key, normalized_value);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_identity_lookup ON hzb_entity_identity(identity_key, normalized_value);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_identity_entity ON hzb_entity_identity(entity_id);

CREATE TABLE IF NOT EXISTS hzb_entity_monitor_bind (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_id BIGINT NOT NULL,
    monitor_id BIGINT NOT NULL,
    bind_type VARCHAR(32) NOT NULL,
    bind_source VARCHAR(64) NOT NULL,
    status VARCHAR(16) NOT NULL,
    score INT NOT NULL DEFAULT 100,
    match_context TEXT,
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_entity_monitor_bind ON hzb_entity_monitor_bind(entity_id, monitor_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_monitor_bind_entity ON hzb_entity_monitor_bind(entity_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_monitor_bind_monitor ON hzb_entity_monitor_bind(monitor_id);

CREATE TABLE IF NOT EXISTS hzb_entity_relation (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    source_entity_id BIGINT NOT NULL,
    target_entity_id BIGINT,
    target_ref VARCHAR(255),
    relation_type VARCHAR(32) NOT NULL,
    relation_source VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL,
    score INT NOT NULL DEFAULT 100,
    description VARCHAR(255),
    attributes TEXT,
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_entity_relation ON hzb_entity_relation(source_entity_id, target_entity_id, relation_type);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_relation_source ON hzb_entity_relation(source_entity_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_relation_target ON hzb_entity_relation(target_entity_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_relation_target_ref ON hzb_entity_relation(target_ref);

CREATE TABLE IF NOT EXISTS hzb_entity_definition_activity (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_id BIGINT NOT NULL,
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    activity_type VARCHAR(32) NOT NULL,
    format VARCHAR(16) NOT NULL,
    status VARCHAR(16) NOT NULL,
    summary VARCHAR(128) NOT NULL,
    detail VARCHAR(255),
    creator VARCHAR(64),
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_definition_activity_entity
    ON hzb_entity_definition_activity(entity_id);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_definition_activity_workspace_time
    ON hzb_entity_definition_activity(workspace_id, gmt_create);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_definition_activity_time
    ON hzb_entity_definition_activity(gmt_create);

CREATE TABLE IF NOT EXISTS hzb_entity_governance_state (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    state_scope VARCHAR(32) NOT NULL,
    state_kind VARCHAR(32) NOT NULL,
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    state_key VARCHAR(128) NOT NULL,
    state_name VARCHAR(128),
    status VARCHAR(32),
    content CLOB,
    creator VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_entity_governance_state_scope_kind_workspace_key
    ON hzb_entity_governance_state(state_scope, state_kind, workspace_id, state_key);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_governance_state_scope_kind
    ON hzb_entity_governance_state(state_scope, state_kind);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_governance_state_scope_kind_workspace
    ON hzb_entity_governance_state(state_scope, state_kind, workspace_id);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_governance_state_update
    ON hzb_entity_governance_state(gmt_update);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_governance_state_creator
    ON hzb_entity_governance_state(creator);

CREATE TABLE IF NOT EXISTS hzb_auth_token (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255),
    token_hash VARCHAR(128) NOT NULL,
    token_mask VARCHAR(64),
    token_scope VARCHAR(32) NOT NULL DEFAULT 'api-admin',
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    status TINYINT NOT NULL DEFAULT 0,
    creator VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expire_time TIMESTAMP,
    last_used_time TIMESTAMP,
    revoked_time TIMESTAMP,
    revoked_by VARCHAR(64)
);

-- 1.9.1 already has this table. Leave legacy tokens without a scope or workspace grant.
ALTER TABLE hzb_auth_token ADD COLUMN IF NOT EXISTS token_scope VARCHAR(32);
ALTER TABLE hzb_auth_token ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(64);
ALTER TABLE hzb_auth_token ADD COLUMN IF NOT EXISTS revoked_time TIMESTAMP;
ALTER TABLE hzb_auth_token ADD COLUMN IF NOT EXISTS revoked_by VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_auth_token_hash ON hzb_auth_token(token_hash);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_creator ON hzb_auth_token(creator);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_scope ON hzb_auth_token(token_scope);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_workspace ON hzb_auth_token(workspace_id);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_scope_workspace ON hzb_auth_token(token_scope, workspace_id);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_status ON hzb_auth_token(status);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_revoked_by ON hzb_auth_token(revoked_by);

CREATE TABLE IF NOT EXISTS hzb_signal_saved_view (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    revision BIGINT NOT NULL DEFAULT 0,
    creator VARCHAR(255) NOT NULL,
    signal VARCHAR(32) NOT NULL,
    view_key VARCHAR(128) NOT NULL,
    label VARCHAR(255) NOT NULL,
    description VARCHAR(512),
    route VARCHAR(2048) NOT NULL,
    query_snapshot TEXT,
    payload TEXT,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_signal_saved_view_signal_key
    ON hzb_signal_saved_view(signal, view_key);

CREATE INDEX IF NOT EXISTS idx_hzb_signal_saved_view_signal
    ON hzb_signal_saved_view(signal);

CREATE INDEX IF NOT EXISTS idx_hzb_signal_saved_view_update
    ON hzb_signal_saved_view(update_time);

CREATE TABLE IF NOT EXISTS hzb_signal_dashboard_panel_draft (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    creator VARCHAR(255) NOT NULL,
    signal VARCHAR(32) NOT NULL,
    draft_key VARCHAR(128) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description VARCHAR(512),
    visualization VARCHAR(32) NOT NULL,
    route VARCHAR(2048) NOT NULL,
    query_snapshot TEXT,
    payload TEXT,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_signal_dashboard_panel_draft_creator_signal_key
    ON hzb_signal_dashboard_panel_draft(creator, signal, draft_key);

CREATE INDEX IF NOT EXISTS idx_hzb_signal_dashboard_panel_draft_creator_signal
    ON hzb_signal_dashboard_panel_draft(creator, signal);

CREATE INDEX IF NOT EXISTS idx_hzb_signal_dashboard_panel_draft_update
    ON hzb_signal_dashboard_panel_draft(update_time);

CREATE TABLE IF NOT EXISTS hzb_signal_dashboard (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    creator VARCHAR(255) NOT NULL,
    dashboard_key VARCHAR(128) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description VARCHAR(512),
    tags VARCHAR(512),
    layout TEXT NOT NULL,
    widgets TEXT NOT NULL,
    variables TEXT,
    panel_map TEXT,
    document TEXT,
    revision BIGINT NOT NULL DEFAULT 0,
    version VARCHAR(32),
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_signal_dashboard_key
    ON hzb_signal_dashboard(dashboard_key);

CREATE INDEX IF NOT EXISTS idx_hzb_signal_dashboard_update
    ON hzb_signal_dashboard(update_time);

-- HertzBeat 2.0.0 baseline additions.

-- Add the collector intake token boundary.
ALTER TABLE hzb_auth_token ADD COLUMN IF NOT EXISTS token_audience VARCHAR(32);
ALTER TABLE hzb_auth_token ADD COLUMN IF NOT EXISTS collector_id VARCHAR(128);
ALTER TABLE hzb_auth_token ADD COLUMN IF NOT EXISTS allowed_signals VARCHAR(64);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_collector ON hzb_auth_token(collector_id);

-- Add collector runtime configuration.
ALTER TABLE hzb_collector ADD COLUMN IF NOT EXISTS runtime_config CLOB;

-- Add collector instrumentation intake.
ALTER TABLE hzb_collector ADD COLUMN IF NOT EXISTS instrumentation_intake CLOB;

-- Add managed configuration revision tracking.
ALTER TABLE hzb_config ADD COLUMN IF NOT EXISTS config_revision VARCHAR(36);
UPDATE hzb_config SET config_revision = CAST(RANDOM_UUID() AS VARCHAR)
    WHERE config_revision IS NULL;
ALTER TABLE hzb_config ALTER COLUMN config_revision SET NOT NULL;

-- Add persisted monitor metric layouts.
CREATE TABLE IF NOT EXISTS hzb_monitor_metric_layout (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    creator VARCHAR(255) NOT NULL,
    application VARCHAR(128) NOT NULL,
    schema_version INT NOT NULL,
    layout_document CLOB NOT NULL,
    revision VARCHAR(64) NOT NULL,
    create_time TIMESTAMP NOT NULL,
    update_time TIMESTAMP NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_monitor_metric_layout_creator_app
    ON hzb_monitor_metric_layout(creator, application);

-- Scope persisted alerts by workspace.
ALTER TABLE hzb_alert_single ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(128) NOT NULL DEFAULT 'default';
ALTER TABLE hzb_alert_single DROP CONSTRAINT IF EXISTS unique_fingerprint;
DROP INDEX IF EXISTS unique_fingerprint;
CREATE UNIQUE INDEX IF NOT EXISTS unique_fingerprint
    ON hzb_alert_single(workspace_id, fingerprint);
CREATE INDEX IF NOT EXISTS idx_alert_single_workspace ON hzb_alert_single(workspace_id);

ALTER TABLE hzb_alert_group ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(128) NOT NULL DEFAULT 'default';
ALTER TABLE hzb_alert_group DROP CONSTRAINT IF EXISTS unique_group_key;
DROP INDEX IF EXISTS unique_group_key;
CREATE UNIQUE INDEX IF NOT EXISTS unique_group_key
    ON hzb_alert_group(workspace_id, group_key);
CREATE INDEX IF NOT EXISTS idx_alert_group_workspace ON hzb_alert_group(workspace_id);

-- Add the agent gateway persistence model.
CREATE TABLE IF NOT EXISTS hzb_agent_session (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    session_uid VARCHAR(64) NOT NULL,
    session_key VARCHAR(128) NOT NULL,
    workspace_id VARCHAR(128) NOT NULL DEFAULT 'default',
    channel VARCHAR(64),
    origin_entry_type VARCHAR(32) NOT NULL,
    conversation_id VARCHAR(256),
    actor_type VARCHAR(64),
    actor_id VARCHAR(128),
    actor_roles VARCHAR(1024),
    status VARCHAR(32),
    title VARCHAR(256),
    transcript_sequence BIGINT DEFAULT 0 NOT NULL,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_session_uid ON hzb_agent_session(session_uid);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_session_key ON hzb_agent_session(session_key);
CREATE INDEX IF NOT EXISTS idx_agent_session_owner
    ON hzb_agent_session(workspace_id, channel, actor_type, actor_id);

CREATE TABLE IF NOT EXISTS hzb_agent_run (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    run_uid VARCHAR(64) NOT NULL,
    session_id BIGINT NOT NULL,
    message_id VARCHAR(128) NOT NULL,
    entry_type VARCHAR(32) NOT NULL,
    target_monitor_id BIGINT,
    target_alert_id BIGINT,
    target_collector VARCHAR(128),
    target_context_json TEXT,
    status VARCHAR(32) NOT NULL,
    result_summary TEXT,
    error_message VARCHAR(1024),
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_run_uid ON hzb_agent_run(run_uid);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_run_session_message ON hzb_agent_run(session_id, message_id);
CREATE INDEX IF NOT EXISTS idx_agent_run_session ON hzb_agent_run(session_id);
CREATE INDEX IF NOT EXISTS idx_agent_run_target ON hzb_agent_run(target_monitor_id, target_alert_id);

CREATE TABLE IF NOT EXISTS hzb_agent_tool_call (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tool_call_id VARCHAR(128) NOT NULL,
    run_id BIGINT NOT NULL,
    session_id BIGINT,
    run_uid VARCHAR(64),
    session_uid VARCHAR(64),
    tool_name VARCHAR(128) NOT NULL,
    exposure VARCHAR(64),
    risk VARCHAR(32),
    policy_decision VARCHAR(32),
    status VARCHAR(32) NOT NULL,
    input_json TEXT,
    input_hash VARCHAR(64),
    approval_id VARCHAR(64),
    approval_status VARCHAR(32),
    approval_expires_at TIMESTAMP,
    approval_decided_at TIMESTAMP,
    approval_actor_type VARCHAR(64),
    approval_actor_id VARCHAR(128),
    approval_reason VARCHAR(1024),
    result_output TEXT,
    elapsed_ms BIGINT,
    error_message VARCHAR(1024),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_tool_call_run_call
    ON hzb_agent_tool_call(run_id, tool_call_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_tool_call_approval_id
    ON hzb_agent_tool_call(approval_id);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_run ON hzb_agent_tool_call(run_id);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_session ON hzb_agent_tool_call(session_id);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_name ON hzb_agent_tool_call(tool_name);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_status ON hzb_agent_tool_call(status);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_approval_status ON hzb_agent_tool_call(approval_status);

CREATE TABLE IF NOT EXISTS hzb_agent_transcript_entry (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    session_id BIGINT NOT NULL,
    run_id BIGINT,
    session_sequence BIGINT NOT NULL,
    payload_json TEXT NOT NULL,
    message_role VARCHAR(32) NOT NULL,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_transcript_session_sequence
    ON hzb_agent_transcript_entry(session_id, session_sequence);
CREATE INDEX IF NOT EXISTS idx_agent_transcript_run
    ON hzb_agent_transcript_entry(run_id, session_sequence);
CREATE INDEX IF NOT EXISTS idx_agent_transcript_checkpoint
    ON hzb_agent_transcript_entry(session_id, message_role, session_sequence);

CREATE TABLE IF NOT EXISTS hzb_agent_schedule (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    instruction VARCHAR(4096) NOT NULL,
    cron_expression VARCHAR(64) NOT NULL,
    enabled BOOLEAN DEFAULT TRUE NOT NULL,
    session_id BIGINT,
    receiver_ids VARCHAR(2048) NOT NULL,
    template_id BIGINT,
    created_from_session_uid VARCHAR(64),
    last_trigger_at BIGINT,
    next_trigger_at BIGINT,
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agent_schedule_due
    ON hzb_agent_schedule(enabled, next_trigger_at);
CREATE INDEX IF NOT EXISTS idx_agent_schedule_session
    ON hzb_agent_schedule(session_id);

CREATE TABLE IF NOT EXISTS hzb_alert_analysis_policy (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    workspace_id VARCHAR(128) NOT NULL DEFAULT 'default',
    name VARCHAR(128) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    match_labels VARCHAR(4096) NOT NULL,
    group_by_labels VARCHAR(2048) NOT NULL,
    window_seconds BIGINT NOT NULL,
    minimum_alert_count INT NOT NULL,
    cooldown_seconds BIGINT NOT NULL,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE hzb_alert_analysis_policy
    ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(128) NOT NULL DEFAULT 'default';
CREATE INDEX IF NOT EXISTS idx_alert_analysis_workspace_enabled
    ON hzb_alert_analysis_policy(workspace_id, enabled);

ALTER TABLE hzb_config ALTER COLUMN content CLOB;

CREATE TABLE IF NOT EXISTS hzb_account (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    username VARCHAR(64) NOT NULL,
    password_hash VARCHAR(100) NOT NULL,
    roles VARCHAR(128) NOT NULL,
    credential_version BIGINT NOT NULL,
    disabled BOOLEAN NOT NULL,
    bootstrap_slot SMALLINT,
    CONSTRAINT uk_hzb_account_username UNIQUE (username),
    CONSTRAINT uk_hzb_account_bootstrap UNIQUE (bootstrap_slot)
);

CREATE TABLE IF NOT EXISTS hzb_installation (
    id SMALLINT PRIMARY KEY,
    installation_fingerprint VARCHAR(64) NOT NULL UNIQUE,
    complete BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS hzb_alert_integration_verification (
    workspace_id VARCHAR(128) NOT NULL,
    source VARCHAR(64) NOT NULL,
    status VARCHAR(16) NOT NULL,
    started_at BIGINT NOT NULL,
    verified_at BIGINT,
    PRIMARY KEY (workspace_id, source)
);

-- AI Workbench permissions, batch workflows and metadata compatibility.
CREATE TABLE IF NOT EXISTS hzb_agent_permission_state (
    id VARCHAR(64) PRIMARY KEY,
    session_uid VARCHAR(64) NOT NULL,
    mode VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
    generation BIGINT NOT NULL DEFAULT 0,
    expires_at BIGINT NOT NULL DEFAULT 0,
    roles_hash VARCHAR(64),
    challenge_hash VARCHAR(64),
    challenge_generation BIGINT NOT NULL DEFAULT 0,
    not_before BIGINT NOT NULL DEFAULT 0,
    challenge_expires_at BIGINT NOT NULL DEFAULT 0,
    consumed_challenge_hash VARCHAR(64),
    consumed_generation BIGINT NOT NULL DEFAULT 0,
    consumed_grant_generation BIGINT NOT NULL DEFAULT 0,
    row_version BIGINT
);

CREATE TABLE IF NOT EXISTS hzb_agent_permission_audit (
    id VARCHAR(64) PRIMARY KEY,
    scope_id VARCHAR(64) NOT NULL,
    session_uid VARCHAR(64) NOT NULL,
    actor_id VARCHAR(128) NOT NULL,
    workspace_id VARCHAR(128) NOT NULL,
    action VARCHAR(32) NOT NULL,
    generation BIGINT NOT NULL DEFAULT 0,
    occurred_at BIGINT NOT NULL DEFAULT 0,
    expires_at BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hzb_website_batch_item (
    id VARCHAR(64) PRIMARY KEY,
    input_hash VARCHAR(64) NOT NULL,
    state VARCHAR(32) NOT NULL,
    monitor_id BIGINT,
    reason VARCHAR(64),
    version BIGINT
);
ALTER TABLE hzb_agent_run ADD COLUMN IF NOT EXISTS batch_root_run_uid VARCHAR(64);
ALTER TABLE hzb_agent_run ADD COLUMN IF NOT EXISTS batch_parent_run_uid VARCHAR(64);
ALTER TABLE hzb_agent_run ADD COLUMN IF NOT EXISTS batch_segment INT;
ALTER TABLE hzb_agent_run ADD COLUMN IF NOT EXISTS batch_read_only BOOLEAN;
CREATE INDEX IF NOT EXISTS idx_agent_run_batch_root ON hzb_agent_run(batch_root_run_uid);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_run_batch_parent ON hzb_agent_run(batch_parent_run_uid);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_run_batch_segment ON hzb_agent_run(batch_root_run_uid, batch_segment);

-- Legacy AI conversation credentials remain encrypted; existing rows stay unchanged.
ALTER TABLE IF EXISTS hzb_ai_conversation ADD COLUMN IF NOT EXISTS security_data VARCHAR(255);

-- MySQL LONGTEXT/TEXT aliases are VARCHAR in H2; preserve the mapped LOB types.
ALTER TABLE IF EXISTS hzb_ai_message ALTER COLUMN content CLOB;
ALTER TABLE IF EXISTS hzb_define ALTER COLUMN content CLOB;
ALTER TABLE IF EXISTS hzb_notice_template ALTER COLUMN content CLOB;
ALTER TABLE IF EXISTS hzb_collector ALTER COLUMN runtime_config CLOB;
ALTER TABLE IF EXISTS hzb_collector ALTER COLUMN instrumentation_intake CLOB;
ALTER TABLE IF EXISTS hzb_monitor_metric_layout ALTER COLUMN layout_document CLOB;
ALTER TABLE IF EXISTS hzb_signal_dashboard_panel_draft ALTER COLUMN query_snapshot CLOB;
ALTER TABLE IF EXISTS hzb_signal_dashboard_panel_draft ALTER COLUMN payload CLOB;
ALTER TABLE IF EXISTS hzb_entity_identity ALTER COLUMN primary_identity BOOLEAN;

-- Preserve newly mapped optional notification fields without changing existing receiver data.
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS ntfy_server_url VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS ntfy_token VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS ntfy_topic VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS wpush_channel VARCHAR(64);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS wpush_token VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS wpush_topic_code VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS teams_web_hook_url VARCHAR(1000);
ALTER TABLE IF EXISTS hzb_sop_schedule ALTER COLUMN enabled BOOLEAN;

-- Service assignment
CREATE TABLE IF NOT EXISTS hzb_service_assignment (
    service_key VARCHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(128) NOT NULL,
    service_name VARCHAR(128) NOT NULL,
    service_namespace VARCHAR(128),
    entity_id BIGINT,
    assignment_mode VARCHAR(16) NOT NULL,
    revision BIGINT NOT NULL,
    FOREIGN KEY (entity_id) REFERENCES hzb_entity(id) ON DELETE SET NULL
);
CREATE INDEX idx_service_assignment_name ON hzb_service_assignment(workspace_id, service_name);

-- Monitor workspace
ALTER TABLE hzb_monitor ADD COLUMN workspace_id VARCHAR(64);
CREATE INDEX idx_hzb_monitor_workspace_app ON hzb_monitor(workspace_id, app);

-- Released monitors had no workspace. Do not claim ambiguous or orphaned bindings.
UPDATE hzb_monitor SET workspace_id = 'default'
WHERE NOT EXISTS (SELECT 1 FROM hzb_entity_monitor_bind b WHERE b.monitor_id = hzb_monitor.id);

UPDATE hzb_monitor SET workspace_id = (
  SELECT MAX(e.workspace_id) FROM hzb_entity_monitor_bind b
  JOIN hzb_entity e ON e.id = b.entity_id
  WHERE b.monitor_id = hzb_monitor.id AND LOWER(b.status) = 'active' AND TRIM(e.workspace_id) <> ''
) WHERE 1 = (SELECT COUNT(*) FROM hzb_entity_monitor_bind b
             WHERE b.monitor_id = hzb_monitor.id AND LOWER(b.status) = 'active');

-- Signal dashboard workspace
ALTER TABLE hzb_signal_dashboard ADD COLUMN workspace_id VARCHAR(64);
UPDATE hzb_signal_dashboard SET workspace_id = 'default' WHERE workspace_id IS NULL;
CREATE INDEX idx_hzb_signal_dashboard_workspace ON hzb_signal_dashboard(workspace_id, update_time);

-- Service map binding
CREATE TABLE IF NOT EXISTS hzb_service_map_binding (
    service_key VARCHAR(512) PRIMARY KEY,
    revision BIGINT NOT NULL DEFAULT 0,
    target_basis_points INTEGER,
    window_days INTEGER,
    component_id BIGINT
);

-- Otlp normalization policy
CREATE TABLE IF NOT EXISTS hzb_otlp_normalization_policy (
    workspace_id VARCHAR(128) PRIMARY KEY,
    revision BIGINT NOT NULL,
    rules_json TEXT NOT NULL
);

-- Service metric objective
ALTER TABLE hzb_service_map_binding ADD COLUMN objective_json TEXT;

-- Service objective targets
ALTER TABLE hzb_service_map_binding ADD COLUMN objective_targets_json TEXT;

-- Service objective burn rate
ALTER TABLE hzb_service_map_binding ADD COLUMN burn_rate_json TEXT;

-- Alert definition workspace
ALTER TABLE hzb_alert_define ADD COLUMN workspace_id VARCHAR(64);
UPDATE hzb_alert_define SET workspace_id = 'default' WHERE workspace_id IS NULL;
CREATE INDEX idx_hzb_alert_define_workspace ON hzb_alert_define(workspace_id, type, id);

-- Workspace incident
CREATE TABLE hzb_workspace_incident (
    workspace_id VARCHAR(64) NOT NULL,
    incident_key VARCHAR(36) NOT NULL,
    title VARCHAR(120) NOT NULL,
    severity VARCHAR(8) NOT NULL,
    creator VARCHAR(255) NOT NULL,
    created_at BIGINT NOT NULL,
    signal_json TEXT NOT NULL,
    PRIMARY KEY (workspace_id, incident_key)
);

CREATE INDEX idx_workspace_incident_created ON hzb_workspace_incident (workspace_id, created_at, incident_key);

-- Metric tag policy
CREATE TABLE hzb_metric_tag_policy (
    workspace_id VARCHAR(128) NOT NULL,
    metric_name VARCHAR(255) NOT NULL,
    revision BIGINT NOT NULL,
    policy_json TEXT NOT NULL,
    previous_json TEXT NOT NULL,
    PRIMARY KEY (workspace_id, metric_name)
);

-- Metric governance
CREATE TABLE hzb_metric_governance (
    workspace_id VARCHAR(128) NOT NULL,
    policy_kind VARCHAR(16) NOT NULL,
    metric_key VARCHAR(255) NOT NULL,
    metric_name VARCHAR(255) NOT NULL,
    revision BIGINT NOT NULL,
    setting VARCHAR(8) NOT NULL,
    previous_setting VARCHAR(8) NOT NULL,
    PRIMARY KEY (workspace_id, policy_kind, metric_key)
);

CREATE INDEX idx_metric_governance_prefix ON hzb_metric_governance (workspace_id, policy_kind, metric_name);

-- Derived metric
CREATE TABLE hzb_derived_metric (
    workspace_id VARCHAR(128) NOT NULL,
    metric_name VARCHAR(255) NOT NULL,
    revision VARCHAR(36) NOT NULL,
    metric_a VARCHAR(255) NOT NULL,
    metric_b VARCHAR(255),
    formula VARCHAR(256) NOT NULL,
    PRIMARY KEY (workspace_id, metric_name)
);

-- Metric reference table
CREATE TABLE hzb_metric_reference_table (
    workspace_id VARCHAR(128) NOT NULL,
    table_name VARCHAR(64) NOT NULL,
    table_id VARCHAR(36) NOT NULL UNIQUE,
    revision VARCHAR(36) NOT NULL,
    primary_column VARCHAR(128) NOT NULL,
    columns_json TEXT NOT NULL,
    row_count INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, table_name)
);

CREATE TABLE hzb_metric_reference_cell (
    table_id VARCHAR(36) NOT NULL,
    row_num INTEGER NOT NULL,
    column_num INTEGER NOT NULL,
    cell_value VARCHAR(512) NOT NULL,
    PRIMARY KEY (table_id, row_num, column_num),
    FOREIGN KEY (table_id) REFERENCES hzb_metric_reference_table(table_id) ON DELETE CASCADE
);

CREATE INDEX idx_metric_reference_lookup ON hzb_metric_reference_cell (table_id, column_num, cell_value);

-- Log facet catalog
CREATE TABLE hzb_log_facet_catalog (
    workspace_id VARCHAR(128) PRIMARY KEY,
    revision BIGINT NOT NULL,
    has_aliases BOOLEAN NOT NULL,
    definitions TEXT NOT NULL
);

-- Log finding
CREATE TABLE hzb_log_finding (
    owner_key CHAR(64) NOT NULL,
    finding_key VARCHAR(36) NOT NULL,
    created_at BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    cell_json TEXT NOT NULL,
    PRIMARY KEY (owner_key, finding_key)
);

CREATE INDEX idx_log_finding_created ON hzb_log_finding (owner_key, created_at, finding_key);

-- Log error issue
CREATE TABLE hzb_log_error_issue (
    workspace_id VARCHAR(128) NOT NULL,
    source_kind VARCHAR(16) NOT NULL,
    fingerprint CHAR(64) NOT NULL,
    issue_id VARCHAR(36) NOT NULL,
    PRIMARY KEY (workspace_id, source_kind, fingerprint),
    UNIQUE (issue_id)
);

-- Log archive
CREATE TABLE hzb_log_archive (
    workspace_id VARCHAR(128) PRIMARY KEY,
    revision BIGINT NOT NULL,
    rules TEXT NOT NULL
);

CREATE TABLE hzb_log_archive_delivery (
    workspace_id VARCHAR(128) NOT NULL,
    rule_name VARCHAR(48) NOT NULL,
    revision BIGINT NOT NULL,
    outcome VARCHAR(24) NOT NULL,
    reason VARCHAR(32),
    attempted_at BIGINT,
    object_key VARCHAR(1024),
    last_success_at BIGINT,
    PRIMARY KEY (workspace_id, rule_name),
    FOREIGN KEY (workspace_id) REFERENCES hzb_log_archive (workspace_id)
);

-- Log archive view
CREATE TABLE hzb_log_archive_view (
    workspace_id VARCHAR(128) NOT NULL,
    id VARCHAR(36) NOT NULL,
    archive_name VARCHAR(48) NOT NULL,
    query_text VARCHAR(1024) NOT NULL,
    start_ms BIGINT NOT NULL,
    end_ms BIGINT NOT NULL,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    view_name VARCHAR(100),
    retention_days INTEGER,
    object_count INTEGER NOT NULL,
    compressed_bytes BIGINT NOT NULL,
    match_count INTEGER NOT NULL,
    records_json TEXT NOT NULL,
    PRIMARY KEY (workspace_id, id)
);

CREATE INDEX idx_log_archive_view_list ON hzb_log_archive_view (workspace_id, created_at, id);
CREATE INDEX idx_log_archive_view_expiry ON hzb_log_archive_view (expires_at);

-- Log issue lifecycle
ALTER TABLE hzb_log_error_issue ADD COLUMN issue_status VARCHAR(16) DEFAULT 'open' NOT NULL;
ALTER TABLE hzb_log_error_issue ADD COLUMN owner_name VARCHAR(255);
ALTER TABLE hzb_log_error_issue ADD COLUMN revision BIGINT DEFAULT 0 NOT NULL;
ALTER TABLE hzb_log_error_issue ADD COLUMN changed_ns BIGINT DEFAULT 0 NOT NULL;
ALTER TABLE hzb_log_error_issue ADD COLUMN last_seen_ns BIGINT;
ALTER TABLE hzb_log_error_issue ADD COLUMN checked_ms BIGINT;
ALTER TABLE hzb_log_error_issue ADD COLUMN next_check_ms BIGINT;

CREATE INDEX idx_log_issue_due ON hzb_log_error_issue (next_check_ms, issue_id);

CREATE TABLE hzb_log_issue_change (
    issue_id VARCHAR(36) NOT NULL,
    revision BIGINT NOT NULL,
    issue_status VARCHAR(16) NOT NULL,
    owner_name VARCHAR(255),
    actor VARCHAR(255),
    reason VARCHAR(16) NOT NULL,
    changed_ns BIGINT NOT NULL,
    evidence_ns BIGINT,
    excluded_until_ns BIGINT,
    PRIMARY KEY (issue_id, revision),
    FOREIGN KEY (issue_id) REFERENCES hzb_log_error_issue (issue_id)
);

-- Log pipeline
CREATE TABLE hzb_log_pipeline (
    workspace_id VARCHAR(128) PRIMARY KEY,
    revision BIGINT NOT NULL,
    pipelines TEXT NOT NULL
);

-- Log issue first seen
ALTER TABLE hzb_log_error_issue ADD COLUMN first_seen_ns BIGINT;

-- Log generated metrics
CREATE TABLE hzb_log_metric_policy (
    workspace_id VARCHAR(128) PRIMARY KEY,
    revision BIGINT NOT NULL,
    rules TEXT NOT NULL
);
CREATE TABLE hzb_log_metric_window (
    window_id CHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(128) NOT NULL,
    metric_name VARCHAR(100) NOT NULL,
    bucket_ms BIGINT NOT NULL,
    labels TEXT NOT NULL,
    distribution BOOLEAN NOT NULL,
    quantiles BOOLEAN NOT NULL,
    dirty BOOLEAN NOT NULL,
    retry_at BIGINT NOT NULL
);
CREATE INDEX idx_log_metric_ready ON hzb_log_metric_window (dirty, retry_at, bucket_ms);
CREATE TABLE hzb_log_metric_sample (
    workspace_id VARCHAR(128) NOT NULL,
    metric_name VARCHAR(100) NOT NULL,
    event_key CHAR(64) NOT NULL,
    window_id CHAR(64) NOT NULL,
    amount DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (workspace_id, metric_name, event_key),
    FOREIGN KEY (window_id) REFERENCES hzb_log_metric_window (window_id) ON DELETE CASCADE
);
CREATE INDEX idx_log_metric_amount ON hzb_log_metric_sample (window_id, amount);

-- Service dependency decision
CREATE TABLE hzb_service_dependency_decision (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    decision_key VARCHAR(512) NOT NULL UNIQUE,
    workspace_id VARCHAR(128) NOT NULL,
    source_service_name VARCHAR(128) NOT NULL,
    source_service_namespace VARCHAR(128),
    source_environment VARCHAR(128),
    source_entity_id BIGINT,
    start_time BIGINT,
    end_time BIGINT,
    edge_id VARCHAR(512),
    original_peer_name VARCHAR(128),
    original_peer_namespace VARCHAR(128),
    original_peer_environment VARCHAR(128),
    original_peer_technology VARCHAR(128),
    original_peer_basis VARCHAR(255),
    mode VARCHAR(16) NOT NULL,
    target_entity_id BIGINT,
    target_name VARCHAR(255),
    target_namespace VARCHAR(128),
    target_environment VARCHAR(128),
    revision BIGINT NOT NULL,
    FOREIGN KEY (source_entity_id) REFERENCES hzb_entity(id) ON DELETE SET NULL,
    FOREIGN KEY (target_entity_id) REFERENCES hzb_entity(id) ON DELETE SET NULL
);
CREATE INDEX idx_service_dependency_decision_source
    ON hzb_service_dependency_decision(workspace_id, source_service_name);
CREATE INDEX idx_service_dependency_decision_environment
    ON hzb_service_dependency_decision(workspace_id, source_environment);
CREATE INDEX idx_service_dependency_decision_edge
    ON hzb_service_dependency_decision(edge_id);
