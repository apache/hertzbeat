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
    component_of TEXT,
    components TEXT,
    implemented_by TEXT,
    api_interface TEXT,
    inherit_from VARCHAR(255),
    languages TEXT,
    links TEXT,
    contacts TEXT,
    integrations TEXT,
    extensions TEXT,
    hertzbeat TEXT,
    source VARCHAR(32) NOT NULL,
    description VARCHAR(512),
    labels VARCHAR(4096),
    tags TEXT,
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_type ON hzb_entity(entity_type);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_status ON hzb_entity(status);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_name ON hzb_entity(name);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_owner ON hzb_entity(owner);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_workspace ON hzb_entity(workspace_id);

CREATE TABLE IF NOT EXISTS hzb_entity_identity (
    id BIGSERIAL PRIMARY KEY,
    entity_id BIGINT NOT NULL,
    identity_type VARCHAR(32) NOT NULL,
    identity_key VARCHAR(128) NOT NULL,
    identity_value VARCHAR(512) NOT NULL,
    normalized_value VARCHAR(512) NOT NULL,
    priority INT NOT NULL DEFAULT 40,
    primary_identity BOOLEAN NOT NULL DEFAULT FALSE,
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_entity_identity ON hzb_entity_identity(entity_id, identity_key, normalized_value);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_identity_lookup ON hzb_entity_identity(identity_key, normalized_value);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_identity_entity ON hzb_entity_identity(entity_id);

CREATE TABLE IF NOT EXISTS hzb_entity_monitor_bind (
    id BIGSERIAL PRIMARY KEY,
    entity_id BIGINT NOT NULL,
    monitor_id BIGINT NOT NULL,
    bind_type VARCHAR(32) NOT NULL,
    bind_source VARCHAR(64) NOT NULL,
    status VARCHAR(16) NOT NULL,
    score INT NOT NULL DEFAULT 100,
    match_context TEXT,
    creator VARCHAR(64),
    modifier VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_entity_monitor_bind ON hzb_entity_monitor_bind(entity_id, monitor_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_monitor_bind_entity ON hzb_entity_monitor_bind(entity_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_monitor_bind_monitor ON hzb_entity_monitor_bind(monitor_id);

CREATE TABLE IF NOT EXISTS hzb_entity_relation (
    id BIGSERIAL PRIMARY KEY,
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
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_entity_relation ON hzb_entity_relation(source_entity_id, target_entity_id, relation_type);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_relation_source ON hzb_entity_relation(source_entity_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_relation_target ON hzb_entity_relation(target_entity_id);
CREATE INDEX IF NOT EXISTS idx_hzb_entity_relation_target_ref ON hzb_entity_relation(target_ref);

CREATE TABLE IF NOT EXISTS hzb_entity_definition_activity (
    id BIGSERIAL PRIMARY KEY,
    entity_id BIGINT NOT NULL,
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    activity_type VARCHAR(32) NOT NULL,
    format VARCHAR(16) NOT NULL,
    status VARCHAR(16) NOT NULL,
    summary VARCHAR(128) NOT NULL,
    detail VARCHAR(255),
    creator VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_definition_activity_entity
    ON hzb_entity_definition_activity(entity_id);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_definition_activity_workspace_time
    ON hzb_entity_definition_activity(workspace_id, gmt_create);

CREATE INDEX IF NOT EXISTS idx_hzb_entity_definition_activity_time
    ON hzb_entity_definition_activity(gmt_create);

CREATE TABLE IF NOT EXISTS hzb_entity_governance_state (
    id BIGSERIAL PRIMARY KEY,
    state_scope VARCHAR(32) NOT NULL,
    state_kind VARCHAR(32) NOT NULL,
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    state_key VARCHAR(128) NOT NULL,
    state_name VARCHAR(128),
    status VARCHAR(32),
    content TEXT,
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
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(255),
    token_hash VARCHAR(128) NOT NULL,
    token_mask VARCHAR(64),
    token_scope VARCHAR(32) NOT NULL DEFAULT 'api-admin',
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default',
    status SMALLINT NOT NULL DEFAULT 0,
    creator VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expire_time TIMESTAMP NULL,
    last_used_time TIMESTAMP NULL,
    revoked_time TIMESTAMP NULL,
    revoked_by VARCHAR(64)
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_hzb_auth_token_hash ON hzb_auth_token(token_hash);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_creator ON hzb_auth_token(creator);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_scope ON hzb_auth_token(token_scope);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_workspace ON hzb_auth_token(workspace_id);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_scope_workspace ON hzb_auth_token(token_scope, workspace_id);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_status ON hzb_auth_token(status);
CREATE INDEX IF NOT EXISTS idx_hzb_auth_token_revoked_by ON hzb_auth_token(revoked_by);

CREATE TABLE IF NOT EXISTS hzb_signal_saved_view (
    id BIGSERIAL PRIMARY KEY,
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
    id BIGSERIAL PRIMARY KEY,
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
    id BIGSERIAL PRIMARY KEY,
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
ALTER TABLE hzb_collector ADD COLUMN IF NOT EXISTS runtime_config TEXT;

-- Add collector instrumentation intake.
ALTER TABLE hzb_collector ADD COLUMN IF NOT EXISTS instrumentation_intake TEXT;

-- Add managed configuration revision tracking.
ALTER TABLE hzb_config ADD COLUMN IF NOT EXISTS config_revision VARCHAR(36);
UPDATE hzb_config SET config_revision = gen_random_uuid()::text WHERE config_revision IS NULL;
ALTER TABLE hzb_config ALTER COLUMN config_revision SET NOT NULL;

-- Add persisted monitor metric layouts.
CREATE TABLE IF NOT EXISTS hzb_monitor_metric_layout (
    id BIGSERIAL PRIMARY KEY,
    creator VARCHAR(255) NOT NULL,
    application VARCHAR(128) NOT NULL,
    schema_version INTEGER NOT NULL,
    layout_document TEXT NOT NULL,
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
    id BIGSERIAL PRIMARY KEY,
    session_uid VARCHAR(64) NOT NULL,
    session_key VARCHAR(128) NOT NULL,
    workspace_id VARCHAR(128) NOT NULL DEFAULT 'default',
    channel VARCHAR(64), origin_entry_type VARCHAR(32) NOT NULL,
    conversation_id VARCHAR(256), actor_type VARCHAR(64),
    actor_id VARCHAR(128), actor_roles VARCHAR(1024), status VARCHAR(32), title VARCHAR(256),
    transcript_sequence BIGINT NOT NULL DEFAULT 0,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_session_uid ON hzb_agent_session(session_uid);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_session_key ON hzb_agent_session(session_key);
CREATE INDEX IF NOT EXISTS idx_agent_session_owner ON hzb_agent_session(workspace_id, channel, actor_type, actor_id);

CREATE TABLE IF NOT EXISTS hzb_agent_run (
    id BIGSERIAL PRIMARY KEY,
    run_uid VARCHAR(64) NOT NULL, session_id BIGINT NOT NULL, message_id VARCHAR(128) NOT NULL,
    entry_type VARCHAR(32) NOT NULL,
    target_monitor_id BIGINT, target_alert_id BIGINT, target_collector VARCHAR(128),
    target_context_json TEXT,
    status VARCHAR(32) NOT NULL, result_summary TEXT, error_message VARCHAR(1024),
    started_at TIMESTAMP, completed_at TIMESTAMP,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP, gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_run_uid ON hzb_agent_run(run_uid);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_run_session_message ON hzb_agent_run(session_id, message_id);
CREATE INDEX IF NOT EXISTS idx_agent_run_session ON hzb_agent_run(session_id);
CREATE INDEX IF NOT EXISTS idx_agent_run_target ON hzb_agent_run(target_monitor_id, target_alert_id);

CREATE TABLE IF NOT EXISTS hzb_agent_tool_call (
    id BIGSERIAL PRIMARY KEY,
    tool_call_id VARCHAR(128) NOT NULL, run_id BIGINT NOT NULL,
    session_id BIGINT, run_uid VARCHAR(64), session_uid VARCHAR(64),
    tool_name VARCHAR(128) NOT NULL, exposure VARCHAR(64), risk VARCHAR(32),
    policy_decision VARCHAR(32), status VARCHAR(32) NOT NULL,
    input_json TEXT, input_hash VARCHAR(64), approval_id VARCHAR(64),
    approval_status VARCHAR(32), approval_expires_at TIMESTAMP, approval_decided_at TIMESTAMP,
    approval_actor_type VARCHAR(64), approval_actor_id VARCHAR(128), approval_reason VARCHAR(1024),
    result_output TEXT, elapsed_ms BIGINT, error_message VARCHAR(1024),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP, gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_tool_call_run_call ON hzb_agent_tool_call(run_id, tool_call_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_tool_call_approval_id ON hzb_agent_tool_call(approval_id);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_run ON hzb_agent_tool_call(run_id);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_session ON hzb_agent_tool_call(session_id);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_name ON hzb_agent_tool_call(tool_name);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_status ON hzb_agent_tool_call(status);
CREATE INDEX IF NOT EXISTS idx_agent_tool_call_approval_status ON hzb_agent_tool_call(approval_status);

CREATE TABLE IF NOT EXISTS hzb_agent_transcript_entry (
    id BIGSERIAL PRIMARY KEY,
    session_id BIGINT NOT NULL, run_id BIGINT, session_sequence BIGINT NOT NULL,
    payload_json TEXT NOT NULL, message_role VARCHAR(32) NOT NULL,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_agent_transcript_session_sequence
    ON hzb_agent_transcript_entry(session_id, session_sequence);
CREATE INDEX IF NOT EXISTS idx_agent_transcript_run ON hzb_agent_transcript_entry(run_id, session_sequence);
CREATE INDEX IF NOT EXISTS idx_agent_transcript_checkpoint
    ON hzb_agent_transcript_entry(session_id, message_role, session_sequence);

CREATE TABLE IF NOT EXISTS hzb_agent_schedule (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(128) NOT NULL, instruction VARCHAR(4096) NOT NULL,
    cron_expression VARCHAR(64) NOT NULL, enabled BOOLEAN NOT NULL DEFAULT TRUE,
    session_id BIGINT, receiver_ids VARCHAR(2048) NOT NULL, template_id BIGINT,
    created_from_session_uid VARCHAR(64), last_trigger_at BIGINT, next_trigger_at BIGINT,
    creator VARCHAR(64), modifier VARCHAR(64),
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP, gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agent_schedule_due ON hzb_agent_schedule(enabled, next_trigger_at);
CREATE INDEX IF NOT EXISTS idx_agent_schedule_session ON hzb_agent_schedule(session_id);

CREATE TABLE IF NOT EXISTS hzb_alert_analysis_policy (
    id BIGSERIAL PRIMARY KEY,
    workspace_id VARCHAR(128) NOT NULL DEFAULT 'default',
    name VARCHAR(128) NOT NULL, enabled BOOLEAN NOT NULL DEFAULT TRUE,
    match_labels VARCHAR(4096) NOT NULL, group_by_labels VARCHAR(2048) NOT NULL,
    window_seconds BIGINT NOT NULL, minimum_alert_count INTEGER NOT NULL,
    cooldown_seconds BIGINT NOT NULL,
    gmt_create TIMESTAMP DEFAULT CURRENT_TIMESTAMP, gmt_update TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE hzb_alert_analysis_policy
    ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(128) NOT NULL DEFAULT 'default';
CREATE INDEX IF NOT EXISTS idx_alert_analysis_workspace_enabled
    ON hzb_alert_analysis_policy(workspace_id, enabled);

ALTER TABLE hzb_config ALTER COLUMN content TYPE TEXT;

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

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'hzb_sop_schedule' AND column_name = 'enabled'
                     AND data_type <> 'boolean') THEN
        ALTER TABLE hzb_sop_schedule ALTER COLUMN enabled DROP DEFAULT;
        ALTER TABLE hzb_sop_schedule ALTER COLUMN enabled TYPE BOOLEAN USING enabled <> 0;
        ALTER TABLE hzb_sop_schedule ALTER COLUMN enabled SET DEFAULT TRUE;
    END IF;
END $$;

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

-- Preserve newly mapped optional notification fields without changing existing receiver data.
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS ntfy_server_url VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS ntfy_token VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS ntfy_topic VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS wpush_channel VARCHAR(64);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS wpush_token VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS wpush_topic_code VARCHAR(300);
ALTER TABLE IF EXISTS hzb_notice_receiver ADD COLUMN IF NOT EXISTS teams_web_hook_url VARCHAR(1000);

-- Preserve the non-shrinking V190 expression type.
ALTER TABLE IF EXISTS hzb_alert_define ALTER COLUMN expr TYPE TEXT;

-- Visual inspection workflows, executions and shared variables.
CREATE TABLE IF NOT EXISTS hzb_inspection_workflow (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    draft_version INT NOT NULL,
    published_version INT NOT NULL,
    definition_json TEXT NOT NULL,
    updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS hzb_inspection_workflow_version (
    reference VARCHAR(64) PRIMARY KEY,
    workflow_id VARCHAR(36) NOT NULL,
    revision_number INT NOT NULL,
    draft_version INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    snapshot_json TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    CONSTRAINT uk_inspection_workflow_version UNIQUE (workflow_id, revision_number),
    CONSTRAINT fk_inspection_workflow_version FOREIGN KEY (workflow_id) REFERENCES hzb_inspection_workflow(id)
);
CREATE TABLE IF NOT EXISTS hzb_inspection_workflow_run (
    authorization_owner_principal VARCHAR(256),
    authorization_workspace_id VARCHAR(256),
    execution_mode VARCHAR(16),
    authorization_manifest_json TEXT,
    id VARCHAR(36) PRIMARY KEY,
    workflow_id VARCHAR(36) NOT NULL,
    workflow_ref VARCHAR(64) NOT NULL,
    active_workflow VARCHAR(36) UNIQUE,
    status VARCHAR(24) NOT NULL,
    snapshot_json TEXT NOT NULL,
    inputs_json TEXT NOT NULL,
    timeout_ms INT NOT NULL,
    outputs_json TEXT,
    error_code VARCHAR(80),
    process_cleaned BOOLEAN NOT NULL,
    cancel_requested BOOLEAN NOT NULL,
    created_at BIGINT NOT NULL,
    started_at BIGINT,
    finished_at BIGINT,
    CONSTRAINT fk_inspection_run_version FOREIGN KEY (workflow_ref) REFERENCES hzb_inspection_workflow_version(reference)
);
CREATE INDEX idx_inspection_workflow_run_time ON hzb_inspection_workflow_run (workflow_id, created_at);
CREATE TABLE IF NOT EXISTS hzb_inspection_workflow_event (
    run_id VARCHAR(36) NOT NULL,
    sequence_number BIGINT NOT NULL,
    event_type VARCHAR(80) NOT NULL,
    node_id VARCHAR(128),
    node_run_id VARCHAR(128),
    container_id VARCHAR(128),
    created_at BIGINT NOT NULL,
    PRIMARY KEY (run_id, sequence_number),
    CONSTRAINT fk_inspection_event_run FOREIGN KEY (run_id) REFERENCES hzb_inspection_workflow_run(id)
);

CREATE TABLE IF NOT EXISTS hzb_inspection_action (
    run_id VARCHAR(36) NOT NULL,
    node_run_id VARCHAR(128) NOT NULL,
    node_id VARCHAR(128) NOT NULL,
    action_type VARCHAR(32) NOT NULL,
    state VARCHAR(24) NOT NULL,
    detail_json TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    finished_at BIGINT,
    PRIMARY KEY (run_id, node_run_id)
);

CREATE TABLE IF NOT EXISTS hzb_inspection_schedule (
    authorization_owner_principal VARCHAR(256),
    authorization_workspace_id VARCHAR(256),
    authorization_manifest_json TEXT,
    workflow_id VARCHAR(36) PRIMARY KEY,
    config_version INT NOT NULL,
    workflow_ref VARCHAR(64) NOT NULL,
    enabled BOOLEAN NOT NULL,
    interval_ms BIGINT NOT NULL,
    inputs_json TEXT NOT NULL,
    timeout_ms INT NOT NULL,
    next_fire_at BIGINT,
    CONSTRAINT fk_inspection_schedule_version FOREIGN KEY (workflow_ref) REFERENCES hzb_inspection_workflow_version(reference)
);
CREATE TABLE IF NOT EXISTS hzb_inspection_schedule_occurrence (
    id VARCHAR(36) PRIMARY KEY,
    workflow_id VARCHAR(36) NOT NULL,
    workflow_ref VARCHAR(64) NOT NULL,
    scheduled_at BIGINT NOT NULL,
    status VARCHAR(24) NOT NULL,
    run_id VARCHAR(36),
    error_code VARCHAR(80),
    CONSTRAINT uk_inspection_schedule_slot UNIQUE (workflow_id, scheduled_at)
);
CREATE INDEX idx_inspection_schedule_due ON hzb_inspection_schedule (enabled, next_fire_at);

CREATE TABLE hzb_inspection_editor_checkpoint (
    id VARCHAR(36) PRIMARY KEY,
    owner_id VARCHAR(256) NOT NULL,
    revision INTEGER NOT NULL,
    editor_session_id VARCHAR(36) NOT NULL,
    workflow_id VARCHAR(36),
    base_draft_version INTEGER NOT NULL,
    editor_json TEXT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS hzb_shared_variable (
    id VARCHAR(36) PRIMARY KEY,
    current_version INT NOT NULL
);
CREATE TABLE IF NOT EXISTS hzb_shared_variable_revision (
    reference VARCHAR(64) PRIMARY KEY,
    variable_id VARCHAR(36) NOT NULL,
    version INT NOT NULL,
    name VARCHAR(32) NOT NULL,
    value_type VARCHAR(16) NOT NULL,
    value_json VARCHAR(2048) NOT NULL,
    created_at BIGINT NOT NULL,
    CONSTRAINT fk_shared_variable_revision FOREIGN KEY (variable_id) REFERENCES hzb_shared_variable(id),
    CONSTRAINT uk_shared_variable_version UNIQUE (variable_id, version)
);

CREATE TABLE hzb_inspection_checkpoint_create (
    owner_key BYTEA NOT NULL CHECK (octet_length(owner_key) = 32),
    request_id VARCHAR(36) NOT NULL,
    fingerprint_version INTEGER NOT NULL,
    request_fingerprint BYTEA NOT NULL CHECK (octet_length(request_fingerprint) = 32),
    checkpoint_id VARCHAR(36),
    created_at BIGINT NOT NULL,
    PRIMARY KEY (owner_key, request_id)
);

CREATE INDEX idx_checkpoint_create_target ON hzb_inspection_checkpoint_create(checkpoint_id);

ALTER TABLE hzb_inspection_checkpoint_create ADD CONSTRAINT fk_checkpoint_create_target
    FOREIGN KEY (checkpoint_id) REFERENCES hzb_inspection_editor_checkpoint(id) ON DELETE SET NULL;

-- Standalone versioned model-profile prerequisite.
CREATE TABLE IF NOT EXISTS hzb_model_profile (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    current_version INT NOT NULL,
    row_version BIGINT
);
CREATE TABLE IF NOT EXISTS hzb_model_credential_revision (
    id VARCHAR(36) PRIMARY KEY,
    encrypted_value TEXT NOT NULL,
    revoked_at BIGINT
);
CREATE TABLE IF NOT EXISTS hzb_model_profile_revision (
    id VARCHAR(64) PRIMARY KEY,
    profile_id VARCHAR(36) NOT NULL,
    revision_number INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    provider_uid VARCHAR(64) NOT NULL,
    provider_type VARCHAR(64) NOT NULL,
    provider_code VARCHAR(64),
    base_url VARCHAR(2048) NOT NULL,
    model VARCHAR(256) NOT NULL,
    protocol VARCHAR(64),
    capability VARCHAR(32) NOT NULL,
    model_family VARCHAR(64),
    credential_ref VARCHAR(36),
    created_at BIGINT NOT NULL,
    CONSTRAINT uk_model_profile_revision UNIQUE (profile_id, revision_number),
    CONSTRAINT fk_model_profile_revision FOREIGN KEY (profile_id) REFERENCES hzb_model_profile(id),
    CONSTRAINT fk_model_credential_revision FOREIGN KEY (credential_ref) REFERENCES hzb_model_credential_revision(id)
);
CREATE TABLE IF NOT EXISTS hzb_model_verification (
    revision_id VARCHAR(64) PRIMARY KEY,
    status VARCHAR(64) NOT NULL,
    elapsed_ms BIGINT NOT NULL,
    checked_at BIGINT NOT NULL,
    CONSTRAINT fk_model_verification_revision
        FOREIGN KEY (revision_id) REFERENCES hzb_model_profile_revision(id)
);

-- Inspection-managed credentials, reusable browser sessions and target policy.
CREATE TABLE IF NOT EXISTS hzb_managed_credential (
    id VARCHAR(36) PRIMARY KEY,
    current_version INT NOT NULL,
    revoked BOOLEAN NOT NULL
);
CREATE TABLE IF NOT EXISTS hzb_managed_credential_revision (
    reference VARCHAR(64) PRIMARY KEY,
    credential_id VARCHAR(36) NOT NULL,
    version INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    kind VARCHAR(32) NOT NULL,
    target_origin VARCHAR(2048) NOT NULL,
    account_mask VARCHAR(16) NOT NULL,
    encrypted_payload TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    CONSTRAINT fk_managed_credential_revision FOREIGN KEY (credential_id) REFERENCES hzb_managed_credential(id),
    CONSTRAINT uk_managed_credential_version UNIQUE (credential_id, version)
);
CREATE TABLE IF NOT EXISTS hzb_managed_credential_audit (
    id VARCHAR(36) PRIMARY KEY,
    actor VARCHAR(256) NOT NULL,
    credential_ref VARCHAR(64) NOT NULL,
    action VARCHAR(32) NOT NULL,
    run_id VARCHAR(100),
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS hzb_browser_session (
    credential_binding_ref VARCHAR(64) NOT NULL DEFAULT '',
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    login_url VARCHAR(2048) NOT NULL,
    target_origin VARCHAR(2048) NOT NULL,
    ready_text VARCHAR(500) NOT NULL,
    auth_origins TEXT NOT NULL,
    credential_ref VARCHAR(80) NOT NULL,
    retention_minutes INT NOT NULL,
    generation INT NOT NULL,
    status VARCHAR(32) NOT NULL,
    encrypted_state TEXT,
    checked_at BIGINT,
    valid_until BIGINT,
    issue_sequence INT NOT NULL,
    issue_code VARCHAR(64),
    updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS hzb_browser_session_audit (
    id VARCHAR(36) PRIMARY KEY,
    session_id VARCHAR(36) NOT NULL,
    actor VARCHAR(256) NOT NULL,
    action VARCHAR(32) NOT NULL,
    created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS hzb_credential_target_binding (
    reference VARCHAR(64) PRIMARY KEY,
    credential_ref VARCHAR(64) NOT NULL,
    target_origin VARCHAR(2048) NOT NULL,
    revoked BOOLEAN NOT NULL,
    created_at BIGINT NOT NULL,
    CONSTRAINT fk_credential_target_revision FOREIGN KEY (credential_ref) REFERENCES hzb_managed_credential_revision(reference)
);
CREATE INDEX idx_credential_target_revision ON hzb_credential_target_binding(credential_ref);
CREATE TABLE IF NOT EXISTS hzb_browser_domain_policy (
    partition_key BYTEA NOT NULL CHECK (octet_length(partition_key) = 32),
    workspace_id VARCHAR(256) NOT NULL,
    collector_identity VARCHAR(200) NOT NULL,
    policy_revision BIGINT NOT NULL CHECK (policy_revision > 0),
    rules_json TEXT NOT NULL,
    updated_by VARCHAR(256) NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (partition_key)
);
CREATE TABLE IF NOT EXISTS hzb_browser_target_policy (
    partition_key BYTEA NOT NULL CHECK (octet_length(partition_key) = 32),
    workspace_id VARCHAR(256) NOT NULL,
    owner_principal VARCHAR(256) NOT NULL,
    root_flow_id VARCHAR(200) NOT NULL,
    collector_zone VARCHAR(200) NOT NULL,
    realm_fingerprint VARCHAR(64) NOT NULL,
    policy_revision BIGINT NOT NULL CHECK (policy_revision >= 0),
    rules_json TEXT NOT NULL,
    observations_revision BIGINT NOT NULL CHECK (observations_revision >= 0),
    observations_json TEXT NOT NULL,
    reviewed_definitions_json TEXT NOT NULL,
    reviewed_at BIGINT,
    last_observed_at BIGINT NOT NULL DEFAULT 0,
    updated_by VARCHAR(256) NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (partition_key)
);

-- Historical inspection plans and run evidence.
CREATE TABLE IF NOT EXISTS browser_inspection_plan (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY,
    name VARCHAR(100) NOT NULL,
    target_url VARCHAR(2048) NOT NULL,
    schema_version INT NOT NULL,
    plan_version INT NOT NULL,
    timeout_ms INT NOT NULL,
    workflow_json TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    row_version BIGINT NULL,
    PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS browser_inspection_plan_run (
    id VARCHAR(36) NOT NULL,
    plan_id BIGINT NOT NULL,
    plan_version INT NOT NULL,
    definition_snapshot TEXT NOT NULL,
    started_at BIGINT NOT NULL,
    finished_at BIGINT NULL,
    status VARCHAR(24) NOT NULL,
    duration_ms BIGINT NULL,
    failure_kind VARCHAR(48) NULL,
    stage VARCHAR(32) NULL,
    step_results_json TEXT NULL,
    screenshot_run_id VARCHAR(64) NULL,
    artifact_status VARCHAR(32) NULL,
    report_status VARCHAR(32) NULL,
    cleanup_status VARCHAR(32) NULL,
    config_revision VARCHAR(64) NULL,
    execution_mode VARCHAR(32) NULL,
    model_requests_used INT NULL,
    model_request_budget INT NULL,
    PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS browser_inspection_run (
    id VARCHAR(36) NOT NULL,
    monitor_id BIGINT NOT NULL,
    started_at BIGINT NOT NULL,
    finished_at BIGINT NULL,
    status VARCHAR(24) NOT NULL,
    duration_ms BIGINT NULL,
    failure_kind VARCHAR(48) NULL,
    execution_mode VARCHAR(32) NULL,
    screenshot_run_id VARCHAR(64) NULL,
    error_code VARCHAR(48) NULL,
    trigger_type VARCHAR(16) NOT NULL,
    stage VARCHAR(32) NULL,
    steps_json VARCHAR(8192) NULL,
    report_status VARCHAR(32) NULL,
    artifact_status VARCHAR(32) NULL,
    cleanup_status VARCHAR(32) NULL,
    config_revision VARCHAR(64) NULL,
    model_requests_used INT NULL,
    model_request_budget INT NULL,
    PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS idx_browser_inspection_plan_run_time
    ON browser_inspection_plan_run (plan_id, started_at);
CREATE INDEX IF NOT EXISTS idx_browser_inspection_run_task_time
    ON browser_inspection_run (monitor_id, started_at);

-- Hibernate can create these tables before Flyway. Repair the named integrity constraints if needed.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'uk_model_profile_revision'
                     AND conrelid = 'hzb_model_profile_revision'::regclass) THEN
        ALTER TABLE hzb_model_profile_revision
            ADD CONSTRAINT uk_model_profile_revision UNIQUE (profile_id, revision_number);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'fk_model_profile_revision'
                     AND conrelid = 'hzb_model_profile_revision'::regclass) THEN
        ALTER TABLE hzb_model_profile_revision
            ADD CONSTRAINT fk_model_profile_revision
                FOREIGN KEY (profile_id) REFERENCES hzb_model_profile(id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'fk_model_credential_revision'
                     AND conrelid = 'hzb_model_profile_revision'::regclass) THEN
        ALTER TABLE hzb_model_profile_revision
            ADD CONSTRAINT fk_model_credential_revision
                FOREIGN KEY (credential_ref) REFERENCES hzb_model_credential_revision(id);
    END IF;
END $$;
