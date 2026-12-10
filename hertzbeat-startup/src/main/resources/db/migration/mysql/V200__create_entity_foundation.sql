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
    id BIGINT PRIMARY KEY COMMENT 'Entity ID',
    entity_type VARCHAR(32) NOT NULL COMMENT 'Entity type',
    name VARCHAR(128) NOT NULL COMMENT 'Entity name',
    display_name VARCHAR(128) COMMENT 'Entity display name',
    sub_type VARCHAR(128) COMMENT 'Entity subtype from HertzBeat v1 definition',
    namespace VARCHAR(128) COMMENT 'Namespace',
    environment VARCHAR(128) COMMENT 'Deployment environment',
    status VARCHAR(32) NOT NULL COMMENT 'Aggregated entity status',
    criticality VARCHAR(32) COMMENT 'Entity criticality',
    owner VARCHAR(128) COMMENT 'Entity owner',
    additional_owners TEXT COMMENT 'Additional owners json',
    runbook VARCHAR(512) COMMENT 'Runbook URL or identifier',
    lifecycle VARCHAR(64) COMMENT 'Entity lifecycle',
    tier VARCHAR(64) COMMENT 'Entity tier',
    system_name VARCHAR(128) COMMENT 'Owning system',
    component_of TEXT COMMENT 'Parent components or systems',
    components TEXT COMMENT 'Child components that belong to this system',
    implemented_by TEXT COMMENT 'ImplementedBy references json',
    api_interface TEXT COMMENT 'API interface definition json',
    inherit_from VARCHAR(255) COMMENT 'Entity inheritance reference',
    languages TEXT COMMENT 'Programming languages json',
    links TEXT COMMENT 'Entity links json',
    contacts TEXT COMMENT 'Entity contacts json',
    integrations TEXT COMMENT 'Entity integrations json',
    extensions TEXT COMMENT 'Entity custom extensions json',
    hertzbeat TEXT COMMENT 'HertzBeat definition blocks json',
    source VARCHAR(32) NOT NULL COMMENT 'Entity source',
    description VARCHAR(512) COMMENT 'Entity description',
    labels VARCHAR(4096) COMMENT 'Entity labels json',
    tags TEXT COMMENT 'Entity catalog tags json',
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default' COMMENT 'Entity workspace boundary',
    creator VARCHAR(64) COMMENT 'Creator',
    modifier VARCHAR(64) COMMENT 'Modifier',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    INDEX idx_hzb_entity_type (entity_type),
    INDEX idx_hzb_entity_status (status),
    INDEX idx_hzb_entity_name (name),
    INDEX idx_hzb_entity_owner (owner),
    INDEX idx_hzb_entity_workspace (workspace_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_entity_identity (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_id BIGINT NOT NULL COMMENT 'Entity ID',
    identity_type VARCHAR(32) NOT NULL COMMENT 'Identity source type',
    identity_key VARCHAR(128) NOT NULL COMMENT 'Identity key',
    identity_value VARCHAR(512) NOT NULL COMMENT 'Identity value',
    normalized_value VARCHAR(512) NOT NULL COMMENT 'Normalized identity value',
    priority INT NOT NULL DEFAULT 40 COMMENT 'Identity priority',
    primary_identity TINYINT NOT NULL DEFAULT 0 COMMENT 'Whether primary identity',
    creator VARCHAR(64) COMMENT 'Creator',
    modifier VARCHAR(64) COMMENT 'Modifier',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_entity_identity (entity_id, identity_key, normalized_value),
    INDEX idx_hzb_entity_identity_lookup (identity_key, normalized_value),
    INDEX idx_hzb_entity_identity_entity (entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_entity_monitor_bind (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_id BIGINT NOT NULL COMMENT 'Entity ID',
    monitor_id BIGINT NOT NULL COMMENT 'Monitor ID',
    bind_type VARCHAR(32) NOT NULL COMMENT 'Bind type',
    bind_source VARCHAR(64) NOT NULL COMMENT 'Bind source',
    status VARCHAR(16) NOT NULL COMMENT 'Bind status',
    score INT NOT NULL DEFAULT 100 COMMENT 'Bind score',
    match_context TEXT COMMENT 'Matched identities json',
    creator VARCHAR(64) COMMENT 'Creator',
    modifier VARCHAR(64) COMMENT 'Modifier',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_entity_monitor_bind (entity_id, monitor_id),
    INDEX idx_hzb_entity_monitor_bind_entity (entity_id),
    INDEX idx_hzb_entity_monitor_bind_monitor (monitor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_entity_relation (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    source_entity_id BIGINT NOT NULL COMMENT 'Source entity ID',
    target_entity_id BIGINT NULL COMMENT 'Target entity ID',
    target_ref VARCHAR(255) COMMENT 'Target entity reference',
    relation_type VARCHAR(32) NOT NULL COMMENT 'Relation type',
    relation_source VARCHAR(32) NOT NULL COMMENT 'Relation source',
    status VARCHAR(16) NOT NULL COMMENT 'Relation status',
    score INT NOT NULL DEFAULT 100 COMMENT 'Relation score',
    description VARCHAR(255) COMMENT 'Relation description',
    attributes TEXT COMMENT 'Relation attributes json',
    creator VARCHAR(64) COMMENT 'Creator',
    modifier VARCHAR(64) COMMENT 'Modifier',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_entity_relation (source_entity_id, target_entity_id, relation_type),
    INDEX idx_hzb_entity_relation_source (source_entity_id),
    INDEX idx_hzb_entity_relation_target (target_entity_id),
    INDEX idx_hzb_entity_relation_target_ref (target_ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_entity_definition_activity (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_id BIGINT NOT NULL COMMENT 'Entity ID',
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default' COMMENT 'Workspace ID',
    activity_type VARCHAR(32) NOT NULL COMMENT 'Definition activity type',
    format VARCHAR(16) NOT NULL COMMENT 'Definition format',
    status VARCHAR(16) NOT NULL COMMENT 'Activity status',
    summary VARCHAR(128) NOT NULL COMMENT 'Activity summary',
    detail VARCHAR(255) COMMENT 'Activity detail',
    creator VARCHAR(64) COMMENT 'Creator',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    INDEX idx_hzb_entity_definition_activity_entity (entity_id),
    INDEX idx_hzb_entity_definition_activity_workspace_time (workspace_id, gmt_create),
    INDEX idx_hzb_entity_definition_activity_time (gmt_create)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_entity_governance_state (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    state_scope VARCHAR(32) NOT NULL COMMENT 'Governance scope, such as discovery',
    state_kind VARCHAR(32) NOT NULL COMMENT 'State kind, such as preset or activity',
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default' COMMENT 'Workspace ID',
    state_key VARCHAR(128) NOT NULL COMMENT 'Stable state key',
    state_name VARCHAR(128) COMMENT 'State display name',
    status VARCHAR(32) COMMENT 'State status',
    content TEXT COMMENT 'State JSON content',
    creator VARCHAR(64) COMMENT 'Creator',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_entity_governance_state_scope_kind_workspace_key (state_scope, state_kind, workspace_id, state_key),
    INDEX idx_hzb_entity_governance_state_scope_kind (state_scope, state_kind),
    INDEX idx_hzb_entity_governance_state_scope_kind_workspace (state_scope, state_kind, workspace_id),
    INDEX idx_hzb_entity_governance_state_update (gmt_update),
    INDEX idx_hzb_entity_governance_state_creator (creator)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_auth_token (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) COMMENT 'API token name',
    token_hash VARCHAR(128) NOT NULL COMMENT 'SHA-256 hash of token value',
    token_mask VARCHAR(64) COMMENT 'Masked token value for display',
    token_scope VARCHAR(32) NOT NULL DEFAULT 'api-admin' COMMENT 'Token access scope',
    workspace_id VARCHAR(64) NOT NULL DEFAULT 'default' COMMENT 'Token workspace boundary',
    status TINYINT NOT NULL DEFAULT 0 COMMENT 'Token status, 0 means active',
    creator VARCHAR(64) COMMENT 'Token creator',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    expire_time DATETIME NULL COMMENT 'Expire time, null means long-lived',
    last_used_time DATETIME NULL COMMENT 'Last used time',
    revoked_time DATETIME NULL COMMENT 'Token revoked time',
    revoked_by VARCHAR(64) COMMENT 'Token revoker',
    UNIQUE KEY uk_hzb_auth_token_hash (token_hash),
    INDEX idx_hzb_auth_token_creator (creator),
    INDEX idx_hzb_auth_token_scope (token_scope),
    INDEX idx_hzb_auth_token_workspace (workspace_id),
    INDEX idx_hzb_auth_token_scope_workspace (token_scope, workspace_id),
    INDEX idx_hzb_auth_token_status (status),
    INDEX idx_hzb_auth_token_revoked_by (revoked_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_signal_saved_view (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    revision BIGINT NOT NULL DEFAULT 0,
    creator VARCHAR(255) NOT NULL COMMENT 'Saved view creator',
    `signal` VARCHAR(32) NOT NULL COMMENT 'Signal type: logs, traces, or metrics',
    view_key VARCHAR(128) NOT NULL COMMENT 'Stable saved view key',
    label VARCHAR(255) NOT NULL COMMENT 'Saved view display label',
    description VARCHAR(512) COMMENT 'Saved view description',
    route VARCHAR(2048) NOT NULL COMMENT 'Explorer route snapshot',
    query_snapshot TEXT COMMENT 'Query-state snapshot JSON',
    payload TEXT COMMENT 'Additional saved view payload JSON',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_signal_saved_view_signal_key (`signal`, view_key),
    INDEX idx_hzb_signal_saved_view_signal (`signal`),
    INDEX idx_hzb_signal_saved_view_update (update_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_signal_dashboard_panel_draft (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    creator VARCHAR(255) NOT NULL COMMENT 'Panel draft creator',
    `signal` VARCHAR(32) NOT NULL COMMENT 'Signal type: logs, traces, or metrics',
    draft_key VARCHAR(128) NOT NULL COMMENT 'Stable dashboard panel draft key',
    title VARCHAR(255) NOT NULL COMMENT 'Dashboard panel title',
    description VARCHAR(512) COMMENT 'Dashboard panel description',
    visualization VARCHAR(32) NOT NULL COMMENT 'Dashboard panel visualization type',
    route VARCHAR(2048) NOT NULL COMMENT 'Explorer route snapshot',
    query_snapshot TEXT COMMENT 'Query-state snapshot JSON',
    payload TEXT COMMENT 'Additional dashboard panel payload JSON',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_signal_dashboard_panel_draft_creator_signal_key (creator, `signal`, draft_key),
    INDEX idx_hzb_signal_dashboard_panel_draft_creator_signal (creator, `signal`),
    INDEX idx_hzb_signal_dashboard_panel_draft_update (update_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_signal_dashboard (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    creator VARCHAR(255) NOT NULL COMMENT 'Dashboard creator',
    dashboard_key VARCHAR(128) NOT NULL COMMENT 'Stable dashboard key',
    title VARCHAR(255) NOT NULL COMMENT 'Dashboard title',
    description VARCHAR(512) COMMENT 'Dashboard description',
    tags VARCHAR(512) COMMENT 'Comma-separated dashboard tags',
    layout TEXT NOT NULL COMMENT 'Dashboard layout JSON',
    widgets TEXT NOT NULL COMMENT 'Dashboard widgets JSON',
    variables TEXT COMMENT 'Dashboard variables JSON',
    panel_map TEXT COMMENT 'Dashboard panel grouping JSON',
    document TEXT,
    revision BIGINT NOT NULL DEFAULT 0,
    version VARCHAR(32) COMMENT 'Dashboard schema version',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_signal_dashboard_key (dashboard_key),
    INDEX idx_hzb_signal_dashboard_update (update_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- HertzBeat 2.0.0 baseline additions.
-- Column and index alterations are applied only where the object is missing or
-- still present, so the script stays safe to run against databases Hibernate
-- already updated. The routine is invoked after the plain statements below.
DROP PROCEDURE IF EXISTS ApplyV200Alterations;

DELIMITER //

CREATE PROCEDURE ApplyV200Alterations()
BEGIN

    -- Add the collector intake token boundary.
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_auth_token'
                         AND COLUMN_NAME = 'token_audience') THEN
        ALTER TABLE hzb_auth_token ADD COLUMN token_audience VARCHAR(32) NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_auth_token'
                         AND COLUMN_NAME = 'collector_id') THEN
        ALTER TABLE hzb_auth_token ADD COLUMN collector_id VARCHAR(128) NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_auth_token'
                         AND COLUMN_NAME = 'allowed_signals') THEN
        ALTER TABLE hzb_auth_token ADD COLUMN allowed_signals VARCHAR(64) NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_auth_token'
                         AND INDEX_NAME = 'idx_hzb_auth_token_collector') THEN
        ALTER TABLE hzb_auth_token ADD INDEX idx_hzb_auth_token_collector (collector_id);
    END IF;

    -- Add collector runtime configuration and instrumentation intake.
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_collector'
                         AND COLUMN_NAME = 'runtime_config') THEN
        ALTER TABLE hzb_collector ADD COLUMN runtime_config TEXT NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_collector'
                         AND COLUMN_NAME = 'instrumentation_intake') THEN
        ALTER TABLE hzb_collector ADD COLUMN instrumentation_intake TEXT NULL;
    END IF;

    -- Add managed configuration revision tracking.
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_config'
                         AND COLUMN_NAME = 'config_revision') THEN
        ALTER TABLE hzb_config ADD COLUMN config_revision VARCHAR(36) NULL;
    END IF;
    UPDATE hzb_config SET config_revision = UUID() WHERE config_revision IS NULL;
    ALTER TABLE hzb_config MODIFY COLUMN config_revision VARCHAR(36) NOT NULL;
    ALTER TABLE hzb_config MODIFY COLUMN content TEXT;

    -- Scope persisted alerts by workspace. The fingerprint keys stay ASCII, as
    -- pinned by the B200 baseline, so the composite indexes fit the 3072 byte limit.
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_single'
                         AND COLUMN_NAME = 'workspace_id') THEN
        ALTER TABLE hzb_alert_single ADD COLUMN workspace_id VARCHAR(128) NOT NULL DEFAULT 'default';
    END IF;
    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
               WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_single'
                     AND COLUMN_NAME = 'fingerprint' AND CHARACTER_SET_NAME <> 'ascii') THEN
        ALTER TABLE hzb_alert_single MODIFY COLUMN fingerprint VARCHAR(2048) CHARACTER SET ascii;
    END IF;
    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
               WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_single'
                     AND INDEX_NAME = 'unique_fingerprint') THEN
        ALTER TABLE hzb_alert_single DROP INDEX unique_fingerprint;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_single'
                         AND INDEX_NAME = 'unique_fingerprint') THEN
        ALTER TABLE hzb_alert_single
            ADD CONSTRAINT unique_fingerprint UNIQUE (workspace_id, fingerprint);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_single'
                         AND INDEX_NAME = 'idx_alert_single_workspace') THEN
        ALTER TABLE hzb_alert_single ADD INDEX idx_alert_single_workspace (workspace_id);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_group'
                         AND COLUMN_NAME = 'workspace_id') THEN
        ALTER TABLE hzb_alert_group ADD COLUMN workspace_id VARCHAR(128) NOT NULL DEFAULT 'default';
    END IF;
    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
               WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_group'
                     AND COLUMN_NAME = 'group_key' AND CHARACTER_SET_NAME <> 'ascii') THEN
        ALTER TABLE hzb_alert_group MODIFY COLUMN group_key VARCHAR(2048) CHARACTER SET ascii;
    END IF;
    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
               WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_group'
                     AND INDEX_NAME = 'unique_group_key') THEN
        ALTER TABLE hzb_alert_group DROP INDEX unique_group_key;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_group'
                         AND INDEX_NAME = 'unique_group_key') THEN
        ALTER TABLE hzb_alert_group
            ADD CONSTRAINT unique_group_key UNIQUE (workspace_id, group_key);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_group'
                         AND INDEX_NAME = 'idx_alert_group_workspace') THEN
        ALTER TABLE hzb_alert_group ADD INDEX idx_alert_group_workspace (workspace_id);
    END IF;

    -- Keep the alert analysis policy workspace boundary complete on tables
    -- Hibernate already created.
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_analysis_policy'
                         AND COLUMN_NAME = 'workspace_id') THEN
        ALTER TABLE hzb_alert_analysis_policy
            ADD COLUMN workspace_id VARCHAR(128) NOT NULL DEFAULT 'default';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
                   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hzb_alert_analysis_policy'
                         AND INDEX_NAME = 'idx_alert_analysis_workspace_enabled') THEN
        ALTER TABLE hzb_alert_analysis_policy
            ADD INDEX idx_alert_analysis_workspace_enabled (workspace_id, enabled);
    END IF;

END //

DELIMITER ;


-- Add persisted monitor metric layouts.
CREATE TABLE IF NOT EXISTS hzb_monitor_metric_layout (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    creator VARCHAR(255) NOT NULL,
    application VARCHAR(128) NOT NULL,
    schema_version INT NOT NULL,
    layout_document TEXT NOT NULL,
    revision VARCHAR(64) NOT NULL,
    create_time DATETIME NOT NULL,
    update_time DATETIME NOT NULL,
    UNIQUE KEY uk_hzb_monitor_metric_layout_creator_app (creator, application)
);

-- Add the agent gateway persistence model.
CREATE TABLE IF NOT EXISTS hzb_agent_session (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    session_uid VARCHAR(64) NOT NULL,
    session_key VARCHAR(128) NOT NULL,
    workspace_id VARCHAR(128) NOT NULL DEFAULT 'default',
    channel VARCHAR(64), origin_entry_type VARCHAR(32) NOT NULL,
    conversation_id VARCHAR(256), actor_type VARCHAR(64),
    actor_id VARCHAR(128), actor_roles VARCHAR(1024), status VARCHAR(32), title VARCHAR(256),
    transcript_sequence BIGINT NOT NULL DEFAULT 0,
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_agent_session_uid (session_uid),
    UNIQUE KEY uk_agent_session_key (session_key),
    KEY idx_agent_session_owner (workspace_id, channel, actor_type, actor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_agent_run (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    run_uid VARCHAR(64) NOT NULL,
    session_id BIGINT NOT NULL,
    message_id VARCHAR(128) NOT NULL,
    entry_type VARCHAR(32) NOT NULL,
    target_monitor_id BIGINT, target_alert_id BIGINT, target_collector VARCHAR(128),
    target_context_json TEXT,
    status VARCHAR(32) NOT NULL, result_summary TEXT, error_message VARCHAR(1024),
    started_at DATETIME, completed_at DATETIME,
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_agent_run_uid (run_uid),
    UNIQUE KEY uk_agent_run_session_message (session_id, message_id),
    KEY idx_agent_run_session (session_id),
    KEY idx_agent_run_target (target_monitor_id, target_alert_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_agent_tool_call (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tool_call_id VARCHAR(128) NOT NULL,
    run_id BIGINT NOT NULL,
    session_id BIGINT, run_uid VARCHAR(64), session_uid VARCHAR(64),
    tool_name VARCHAR(128) NOT NULL, exposure VARCHAR(64), risk VARCHAR(32),
    policy_decision VARCHAR(32), status VARCHAR(32) NOT NULL,
    input_json TEXT, input_hash VARCHAR(64), approval_id VARCHAR(64),
    approval_status VARCHAR(32), approval_expires_at DATETIME, approval_decided_at DATETIME,
    approval_actor_type VARCHAR(64), approval_actor_id VARCHAR(128), approval_reason VARCHAR(1024),
    result_output TEXT, elapsed_ms BIGINT, error_message VARCHAR(1024),
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_agent_tool_call_run_call (run_id, tool_call_id),
    UNIQUE KEY uk_agent_tool_call_approval_id (approval_id),
    KEY idx_agent_tool_call_run (run_id), KEY idx_agent_tool_call_session (session_id),
    KEY idx_agent_tool_call_name (tool_name), KEY idx_agent_tool_call_status (status),
    KEY idx_agent_tool_call_approval_status (approval_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_agent_transcript_entry (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    session_id BIGINT NOT NULL, run_id BIGINT, session_sequence BIGINT NOT NULL,
    payload_json TEXT NOT NULL, message_role VARCHAR(32) NOT NULL,
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_agent_transcript_session_sequence (session_id, session_sequence),
    KEY idx_agent_transcript_run (run_id, session_sequence),
    KEY idx_agent_transcript_checkpoint (session_id, message_role, session_sequence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_agent_schedule (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(128) NOT NULL, instruction VARCHAR(4096) NOT NULL,
    cron_expression VARCHAR(64) NOT NULL, enabled BOOLEAN NOT NULL DEFAULT TRUE,
    session_id BIGINT, receiver_ids VARCHAR(2048) NOT NULL, template_id BIGINT,
    created_from_session_uid VARCHAR(64), last_trigger_at BIGINT, next_trigger_at BIGINT,
    creator VARCHAR(64), modifier VARCHAR(64),
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_agent_schedule_due (enabled, next_trigger_at),
    KEY idx_agent_schedule_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_alert_analysis_policy (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    workspace_id VARCHAR(128) NOT NULL DEFAULT 'default',
    name VARCHAR(128) NOT NULL, enabled BOOLEAN NOT NULL DEFAULT TRUE,
    match_labels VARCHAR(4096) NOT NULL, group_by_labels VARCHAR(2048) NOT NULL,
    window_seconds BIGINT NOT NULL, minimum_alert_count INT NOT NULL,
    cooldown_seconds BIGINT NOT NULL,
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_alert_analysis_workspace_enabled (workspace_id, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_account (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CALL ApplyV200Alterations();

DROP PROCEDURE IF EXISTS ApplyV200Alterations;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS hzb_website_batch_item (
    id VARCHAR(64) PRIMARY KEY,
    input_hash VARCHAR(64) NOT NULL,
    state VARCHAR(32) NOT NULL,
    monitor_id BIGINT,
    reason VARCHAR(64),
    version BIGINT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- Existing Hibernate-updated installations may already contain individual columns/indexes.
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_agent_run' AND column_name='batch_root_run_uid')=0, 'ALTER TABLE hzb_agent_run ADD COLUMN batch_root_run_uid VARCHAR(64)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_agent_run' AND column_name='batch_parent_run_uid')=0, 'ALTER TABLE hzb_agent_run ADD COLUMN batch_parent_run_uid VARCHAR(64)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_agent_run' AND column_name='batch_segment')=0, 'ALTER TABLE hzb_agent_run ADD COLUMN batch_segment INT', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_agent_run' AND column_name='batch_read_only')=0, 'ALTER TABLE hzb_agent_run ADD COLUMN batch_read_only BOOLEAN', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='hzb_agent_run' AND index_name='idx_agent_run_batch_root')=0, 'CREATE INDEX idx_agent_run_batch_root ON hzb_agent_run(batch_root_run_uid)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='hzb_agent_run' AND index_name='uk_agent_run_batch_parent')=0, 'CREATE UNIQUE INDEX uk_agent_run_batch_parent ON hzb_agent_run(batch_parent_run_uid)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='hzb_agent_run' AND index_name='uk_agent_run_batch_segment')=0, 'CREATE UNIQUE INDEX uk_agent_run_batch_segment ON hzb_agent_run(batch_root_run_uid, batch_segment)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;

-- Legacy AI conversation credentials remain encrypted; existing rows stay unchanged.
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_ai_conversation')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_ai_conversation' AND column_name='security_data')=0, 'ALTER TABLE hzb_ai_conversation ADD COLUMN security_data VARCHAR(255)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;

-- Preserve newly mapped optional notification fields without changing existing receiver data.
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver' AND column_name='ntfy_server_url')=0, 'ALTER TABLE hzb_notice_receiver ADD COLUMN ntfy_server_url VARCHAR(300)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver' AND column_name='ntfy_token')=0, 'ALTER TABLE hzb_notice_receiver ADD COLUMN ntfy_token VARCHAR(300)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver' AND column_name='ntfy_topic')=0, 'ALTER TABLE hzb_notice_receiver ADD COLUMN ntfy_topic VARCHAR(300)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver' AND column_name='wpush_channel')=0, 'ALTER TABLE hzb_notice_receiver ADD COLUMN wpush_channel VARCHAR(64)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver' AND column_name='wpush_token')=0, 'ALTER TABLE hzb_notice_receiver ADD COLUMN wpush_token VARCHAR(300)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver' AND column_name='wpush_topic_code')=0, 'ALTER TABLE hzb_notice_receiver ADD COLUMN wpush_topic_code VARCHAR(300)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver')=1 AND (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_notice_receiver' AND column_name='teams_web_hook_url')=0, 'ALTER TABLE hzb_notice_receiver ADD COLUMN teams_web_hook_url VARCHAR(1000)', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;

-- Align native Boolean storage with the current MySQL Hibernate mapping.
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_entity_identity' AND column_name='primary_identity' AND data_type<>'bit')=1, 'ALTER TABLE hzb_entity_identity MODIFY COLUMN primary_identity BIT(1) NOT NULL DEFAULT 0 COMMENT ''Whether primary identity''', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_sop_schedule' AND column_name='enabled' AND data_type<>'bit')=1, 'ALTER TABLE hzb_sop_schedule MODIFY COLUMN enabled BIT(1) DEFAULT 1 COMMENT ''Whether the schedule is enabled''', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;

-- Preserve V190's expression widening without reducing existing limits.
SET @hzb_ai_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='hzb_alert_define' AND column_name='expr' AND data_type<>'longtext')=1, 'ALTER TABLE hzb_alert_define MODIFY COLUMN expr LONGTEXT', 'SELECT 1');
PREPARE hzb_ai_statement FROM @hzb_ai_ddl;
EXECUTE hzb_ai_statement;
DEALLOCATE PREPARE hzb_ai_statement;

-- Visual inspection workflows, executions and shared variables.
CREATE TABLE IF NOT EXISTS hzb_inspection_workflow (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    draft_version INT NOT NULL,
    published_version INT NOT NULL,
    definition_json MEDIUMTEXT NOT NULL,
    updated_at BIGINT NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_inspection_workflow_version (
    reference VARCHAR(64) PRIMARY KEY,
    workflow_id VARCHAR(36) NOT NULL,
    revision_number INT NOT NULL,
    draft_version INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    snapshot_json MEDIUMTEXT NOT NULL,
    created_at BIGINT NOT NULL,
    CONSTRAINT uk_inspection_workflow_version UNIQUE (workflow_id, revision_number),
    CONSTRAINT fk_inspection_workflow_version FOREIGN KEY (workflow_id) REFERENCES hzb_inspection_workflow(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_inspection_workflow_run (
    authorization_owner_principal VARCHAR(256),
    authorization_workspace_id VARCHAR(256),
    execution_mode VARCHAR(16),
    authorization_manifest_json MEDIUMTEXT,
    id VARCHAR(36) PRIMARY KEY,
    workflow_id VARCHAR(36) NOT NULL,
    workflow_ref VARCHAR(64) NOT NULL,
    active_workflow VARCHAR(36) UNIQUE,
    status VARCHAR(24) NOT NULL,
    snapshot_json MEDIUMTEXT NOT NULL,
    inputs_json MEDIUMTEXT NOT NULL,
    timeout_ms INT NOT NULL,
    outputs_json MEDIUMTEXT,
    error_code VARCHAR(80),
    process_cleaned BOOLEAN NOT NULL,
    cancel_requested BOOLEAN NOT NULL,
    created_at BIGINT NOT NULL,
    started_at BIGINT,
    finished_at BIGINT,
    CONSTRAINT fk_inspection_run_version FOREIGN KEY (workflow_ref) REFERENCES hzb_inspection_workflow_version(reference)
) ENGINE=InnoDB;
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
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS hzb_inspection_action (
    run_id VARCHAR(36) NOT NULL,
    node_run_id VARCHAR(128) NOT NULL,
    node_id VARCHAR(128) NOT NULL,
    action_type VARCHAR(32) NOT NULL,
    state VARCHAR(24) NOT NULL,
    detail_json MEDIUMTEXT NOT NULL,
    created_at BIGINT NOT NULL,
    finished_at BIGINT,
    PRIMARY KEY (run_id, node_run_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS hzb_inspection_schedule (
    authorization_owner_principal VARCHAR(256),
    authorization_workspace_id VARCHAR(256),
    authorization_manifest_json MEDIUMTEXT,
    workflow_id VARCHAR(36) PRIMARY KEY,
    config_version INT NOT NULL,
    workflow_ref VARCHAR(64) NOT NULL,
    enabled BOOLEAN NOT NULL,
    interval_ms BIGINT NOT NULL,
    inputs_json MEDIUMTEXT NOT NULL,
    timeout_ms INT NOT NULL,
    next_fire_at BIGINT,
    CONSTRAINT fk_inspection_schedule_version FOREIGN KEY (workflow_ref) REFERENCES hzb_inspection_workflow_version(reference)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_inspection_schedule_occurrence (
    id VARCHAR(36) PRIMARY KEY,
    workflow_id VARCHAR(36) NOT NULL,
    workflow_ref VARCHAR(64) NOT NULL,
    scheduled_at BIGINT NOT NULL,
    status VARCHAR(24) NOT NULL,
    run_id VARCHAR(36),
    error_code VARCHAR(80),
    CONSTRAINT uk_inspection_schedule_slot UNIQUE (workflow_id, scheduled_at)
) ENGINE=InnoDB;
CREATE INDEX idx_inspection_schedule_due ON hzb_inspection_schedule (enabled, next_fire_at);

CREATE TABLE hzb_inspection_editor_checkpoint (
    id VARCHAR(36) PRIMARY KEY,
    owner_id VARCHAR(256) NOT NULL,
    revision INTEGER NOT NULL,
    editor_session_id VARCHAR(36) NOT NULL,
    workflow_id VARCHAR(36),
    base_draft_version INTEGER NOT NULL,
    editor_json MEDIUMTEXT NOT NULL,
    updated_at BIGINT NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS hzb_shared_variable (
    id VARCHAR(36) PRIMARY KEY,
    current_version INT NOT NULL
) ENGINE=InnoDB;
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
) ENGINE=InnoDB;

CREATE TABLE hzb_inspection_checkpoint_create (
    owner_key BINARY(32) NOT NULL,
    request_id VARCHAR(36) NOT NULL,
    fingerprint_version INTEGER NOT NULL,
    request_fingerprint BINARY(32) NOT NULL,
    checkpoint_id VARCHAR(36),
    created_at BIGINT NOT NULL,
    PRIMARY KEY (owner_key, request_id)
) ENGINE=InnoDB;

CREATE INDEX idx_checkpoint_create_target ON hzb_inspection_checkpoint_create(checkpoint_id);

ALTER TABLE hzb_inspection_checkpoint_create ADD CONSTRAINT fk_checkpoint_create_target
    FOREIGN KEY (checkpoint_id) REFERENCES hzb_inspection_editor_checkpoint(id) ON DELETE SET NULL;

-- Standalone versioned model-profile prerequisite.
CREATE TABLE IF NOT EXISTS hzb_model_profile (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    current_version INT NOT NULL,
    row_version BIGINT
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_model_credential_revision (
    id VARCHAR(36) PRIMARY KEY,
    encrypted_value TEXT NOT NULL,
    revoked_at BIGINT
) ENGINE=InnoDB;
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
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_model_verification (
    revision_id VARCHAR(64) PRIMARY KEY,
    status VARCHAR(64) NOT NULL,
    elapsed_ms BIGINT NOT NULL,
    checked_at BIGINT NOT NULL,
    CONSTRAINT fk_model_verification_revision
        FOREIGN KEY (revision_id) REFERENCES hzb_model_profile_revision(id)
) ENGINE=InnoDB;

-- Inspection-managed credentials, reusable browser sessions and target policy.
CREATE TABLE IF NOT EXISTS hzb_managed_credential (
    id VARCHAR(36) PRIMARY KEY,
    current_version INT NOT NULL,
    revoked BOOLEAN NOT NULL
) ENGINE=InnoDB;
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
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_managed_credential_audit (
    id VARCHAR(36) PRIMARY KEY,
    actor VARCHAR(256) NOT NULL,
    credential_ref VARCHAR(64) NOT NULL,
    action VARCHAR(32) NOT NULL,
    run_id VARCHAR(100),
    created_at BIGINT NOT NULL
) ENGINE=InnoDB;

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
    encrypted_state LONGTEXT,
    checked_at BIGINT,
    valid_until BIGINT,
    issue_sequence INT NOT NULL,
    issue_code VARCHAR(64),
    updated_at BIGINT NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_browser_session_audit (
    id VARCHAR(36) PRIMARY KEY,
    session_id VARCHAR(36) NOT NULL,
    actor VARCHAR(256) NOT NULL,
    action VARCHAR(32) NOT NULL,
    created_at BIGINT NOT NULL
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_credential_target_binding (
    reference VARCHAR(64) PRIMARY KEY,
    credential_ref VARCHAR(64) NOT NULL,
    target_origin VARCHAR(2048) NOT NULL,
    revoked BOOLEAN NOT NULL,
    created_at BIGINT NOT NULL,
    CONSTRAINT fk_credential_target_revision FOREIGN KEY (credential_ref) REFERENCES hzb_managed_credential_revision(reference)
) ENGINE=InnoDB;
CREATE INDEX idx_credential_target_revision ON hzb_credential_target_binding(credential_ref);
CREATE TABLE IF NOT EXISTS hzb_browser_domain_policy (
    partition_key BINARY(32) NOT NULL,
    workspace_id VARCHAR(256) NOT NULL,
    collector_identity VARCHAR(200) NOT NULL,
    policy_revision BIGINT NOT NULL CHECK (policy_revision > 0),
    rules_json TEXT NOT NULL,
    updated_by VARCHAR(256) NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (partition_key)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS hzb_browser_target_policy (
    partition_key BINARY(32) NOT NULL,
    workspace_id VARCHAR(256) NOT NULL,
    owner_principal VARCHAR(256) NOT NULL,
    root_flow_id VARCHAR(200) NOT NULL,
    collector_zone VARCHAR(200) NOT NULL,
    realm_fingerprint VARCHAR(64) NOT NULL,
    policy_revision BIGINT NOT NULL CHECK (policy_revision >= 0),
    rules_json MEDIUMTEXT NOT NULL,
    observations_revision BIGINT NOT NULL CHECK (observations_revision >= 0),
    observations_json MEDIUMTEXT NOT NULL,
    reviewed_definitions_json MEDIUMTEXT NOT NULL,
    reviewed_at BIGINT,
    last_observed_at BIGINT NOT NULL DEFAULT 0,
    updated_by VARCHAR(256) NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (partition_key)
) ENGINE=InnoDB;

-- Historical inspection plans and run evidence.
CREATE TABLE IF NOT EXISTS browser_inspection_plan (
    id BIGINT NOT NULL AUTO_INCREMENT,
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
) ENGINE=InnoDB;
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
) ENGINE=InnoDB;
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
) ENGINE=InnoDB;

SET @history_index_sql = (
    SELECT IF(
        COUNT(*) = 0,
        'CREATE INDEX idx_browser_inspection_plan_run_time ON browser_inspection_plan_run (plan_id, started_at)',
        'SELECT 1'
    )
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = 'browser_inspection_plan_run'
      AND index_name = 'idx_browser_inspection_plan_run_time'
);
PREPARE history_index_stmt FROM @history_index_sql;
EXECUTE history_index_stmt;
DEALLOCATE PREPARE history_index_stmt;

SET @history_index_sql = (
    SELECT IF(
        COUNT(*) = 0,
        'CREATE INDEX idx_browser_inspection_run_task_time ON browser_inspection_run (monitor_id, started_at)',
        'SELECT 1'
    )
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = 'browser_inspection_run'
      AND index_name = 'idx_browser_inspection_run_task_time'
);
PREPARE history_index_stmt FROM @history_index_sql;
EXECUTE history_index_stmt;
DEALLOCATE PREPARE history_index_stmt;

-- Hibernate can create these tables before Flyway. Repair the named integrity constraints if needed.
SET @hzb_model_ddl = IF((SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='hzb_model_profile_revision' AND constraint_name='uk_model_profile_revision')=0, 'ALTER TABLE hzb_model_profile_revision ADD CONSTRAINT uk_model_profile_revision UNIQUE (profile_id, revision_number)', 'SELECT 1');
PREPARE hzb_model_statement FROM @hzb_model_ddl;
EXECUTE hzb_model_statement;
DEALLOCATE PREPARE hzb_model_statement;
SET @hzb_model_ddl = IF((SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='hzb_model_profile_revision' AND constraint_name='fk_model_profile_revision')=0, 'ALTER TABLE hzb_model_profile_revision ADD CONSTRAINT fk_model_profile_revision FOREIGN KEY (profile_id) REFERENCES hzb_model_profile(id)', 'SELECT 1');
PREPARE hzb_model_statement FROM @hzb_model_ddl;
EXECUTE hzb_model_statement;
DEALLOCATE PREPARE hzb_model_statement;
SET @hzb_model_ddl = IF((SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='hzb_model_profile_revision' AND constraint_name='fk_model_credential_revision')=0, 'ALTER TABLE hzb_model_profile_revision ADD CONSTRAINT fk_model_credential_revision FOREIGN KEY (credential_ref) REFERENCES hzb_model_credential_revision(id)', 'SELECT 1');
PREPARE hzb_model_statement FROM @hzb_model_ddl;
EXECUTE hzb_model_statement;
DEALLOCATE PREPARE hzb_model_statement;
