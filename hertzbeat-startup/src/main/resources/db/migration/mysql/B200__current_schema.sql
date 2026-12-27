-- Licensed to the Apache Software Foundation (ASF) under one or more
-- contributor license agreements.  See the NOTICE file distributed with
-- this work for additional information regarding copyright ownership.
-- The ASF licenses this file to You under the Apache License, Version 2.0
-- (the "License"); you may not use this file except in compliance with
-- the License.  You may obtain a copy of the License at
--
--     http://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing, software
-- distributed under the License is distributed on an "AS IS" BASIS,
-- WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
-- See the License for the specific language governing permissions and
-- limitations under the License.

--
-- Current V200 schema baseline for provisioning an empty MySQL target.
-- Historical databases apply the same-version V200 migration instead.

    create table hzb_ai_conversation (
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        creator varchar(255),
        modifier varchar(255),
        title varchar(255),
        security_data varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_ai_message (
        conversation_id bigint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        creator varchar(255),
        modifier varchar(255),
        role varchar(255),
        content longtext not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_alert_define (
        enable bit not null,
        period integer,
        times integer,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        datasource varchar(100),
        name varchar(100) not null,
        expr longtext,
        labels varchar(2048),
        template varchar(2048),
        annotations varchar(4096),
        creator varchar(255),
        modifier varchar(255),
        type varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_alert_define_monitor_bind (
        alert_define_id bigint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        monitor_id bigint,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_alert_group (
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        common_labels varchar(2048),
        group_key varchar(2048) character set ascii,
        group_labels varchar(2048),
        alert_fingerprints TEXT,
        common_annotations TEXT,
        creator varchar(255),
        modifier varchar(255),
        status varchar(255),
        workspace_id varchar(128) default 'default' not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_alert_group_converge (
        enable bit,
        gmt_create datetime(6),
        gmt_update datetime(6),
        group_interval bigint,
        group_wait bigint,
        id bigint not null auto_increment,
        repeat_interval bigint,
        name varchar(100) not null,
        group_labels varchar(1024),
        creator varchar(255),
        modifier varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_alert_inhibit (
        enable bit,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        name varchar(100) not null,
        equal_labels varchar(2048),
        source_labels varchar(2048),
        target_labels varchar(2048),
        creator varchar(255),
        modifier varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_alert_silence (
        enable bit not null,
        match_all bit not null,
        times integer,
        type tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        period_end datetime(6),
        period_start datetime(6),
        name varchar(100) not null,
        labels varchar(2048),
        creator varchar(255),
        days varchar(255),
        modifier varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_alert_single (
        trigger_times integer,
        active_at bigint,
        end_at bigint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        start_at bigint,
        fingerprint varchar(2048) character set ascii,
        labels varchar(2048),
        annotations varchar(4096),
        content varchar(4096),
        creator varchar(255),
        modifier varchar(255),
        status varchar(255),
        workspace_id varchar(128) default 'default' not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_bulletin (
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        fields varchar(4096),
        monitor_ids varchar(4096),
        app varchar(255),
        creator varchar(255),
        modifier varchar(255),
        name varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_collector (
        status tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        creator varchar(255),
        ip varchar(255) not null,
        mode varchar(255),
        modifier varchar(255),
        name varchar(255) not null,
        version varchar(255),

        primary key (id),
        check ((status>=0))
    ) engine=InnoDB;

    create table hzb_collector_monitor_bind (
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        monitor_id bigint,
        collector varchar(255),
        creator varchar(255),
        modifier varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_config (
        gmt_create datetime(6),
        gmt_update datetime(6),

        content varchar(8192),
        creator varchar(255),
        modifier varchar(255),
        type varchar(255) not null,
        primary key (type)
    ) engine=InnoDB;

    create table hzb_define (
        gmt_create datetime(6),
        gmt_update datetime(6),
        app varchar(255) not null,
        creator varchar(255),
        modifier varchar(255),
        content longtext,
        primary key (app)
    ) engine=InnoDB;

    create table hzb_grafana_dashboard (
        enabled bit not null,
        monitor_id bigint not null,
        version bigint,
        folder_uid varchar(255),
        slug varchar(255),
        status varchar(255),
        uid varchar(255),
        url varchar(255),
        primary key (monitor_id)
    ) engine=InnoDB;

    create table hzb_history (
        dou float(53),
        int32 integer,
        metric_type tinyint,
        id bigint not null auto_increment,
        time bigint,
        str varchar(2048),
        app varchar(255),
        metric_labels varchar(5000),
        metric varchar(255),
        metrics varchar(255),
        instance varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_metrics_favorite (
        create_time datetime(6),
        id bigint not null auto_increment,
        monitor_id bigint not null,
        creator varchar(255) not null,
        metrics_name varchar(255) not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_monitor (
        intervals integer,
        status tinyint not null,
        type tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null,
        job_id bigint,
        schedule_type varchar(20),
        app varchar(100),
        cron_expression varchar(100),
        instance varchar(100),
        name varchar(100),
        scrape varchar(100),
        annotations varchar(4096),
        labels varchar(4096),
        creator varchar(255),
        description varchar(255),
        modifier varchar(255),
        primary key (id),
        check ((status<=4) and (status>=0))
    ) engine=InnoDB;

    create table hzb_monitor_bind (
        biz_id bigint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        monitor_id bigint,
        creator varchar(255),
        key_str varchar(255),
        modifier varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_notice_receiver (
        agent_id integer,
        lark_receive_type tinyint,
        type tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        smn_ak varchar(22),
        smn_project_id varchar(32),
        smn_region varchar(32),
        smn_sk varchar(42),
        email varchar(100),
        name varchar(100) not null,
        phone varchar(100),
        access_token varchar(300),
        discord_bot_token varchar(300),
        discord_channel_id varchar(300),
        gotify_token varchar(300),
        hook_auth_token varchar(300),
        hook_auth_type varchar(300),
        server_chan_token varchar(300),
        slack_web_hook_url varchar(300),
        smn_topic_urn varchar(300),
        wechat_id varchar(300),
        hook_url varchar(1000),
        app_id varchar(255),
        app_secret varchar(255),
        chat_id varchar(255),
        corp_id varchar(255),
        creator varchar(255),
        modifier varchar(255),
        party_id varchar(255),
        tag_id varchar(255),
        tg_bot_token varchar(255),
        tg_message_thread_id varchar(255),
        tg_user_id varchar(255),
        user_id varchar(255),
        ntfy_server_url varchar(300),
        ntfy_token varchar(300),
        ntfy_topic varchar(300),
        wpush_channel varchar(64),
        wpush_token varchar(300),
        wpush_topic_code varchar(300),
        teams_web_hook_url varchar(1000),
        primary key (id),
        check ((type>=0))
    ) engine=InnoDB;

    create table hzb_notice_rule (
        enable bit not null,
        filter_all bit not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        period_end datetime(6),
        period_start datetime(6),
        template_id bigint,
        name varchar(100) not null,
        template_name varchar(100),
        labels varchar(2048),
        creator varchar(255),
        days varchar(255),
        modifier varchar(255),
        receiver_id varchar(255) not null,
        receiver_name varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_notice_template (
        preset boolean default false,
        type tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        name varchar(100) not null,
        creator varchar(255),
        modifier varchar(255),
        content text not null,
        primary key (id),
        check ((type>=0))
    ) engine=InnoDB;

    create table hzb_param (
        type tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        monitor_id bigint,
        field varchar(100) not null,
        param_value varchar(8126),
        primary key (id),
        check ((type>=0))
    ) engine=InnoDB;

    create table hzb_param_define (
        hide bit not null,
        param_limit smallint,
        required bit not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        name varchar(2048),
        param_options varchar(2048),
        app varchar(255),
        creator varchar(255),
        default_value varchar(255),
        depend varchar(255),
        field varchar(255),
        key_alias varchar(255),
        modifier varchar(255),
        param_range varchar(255),
        placeholder varchar(255),
        type varchar(255),
        value_alias varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_plugin_item (
        id bigint not null auto_increment,
        metadata_id bigint,
        class_identifier varchar(255),
        type enum ('POST_ALERT','POST_COLLECT'),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_plugin_metadata (
        enable_status bit,
        param_count integer,
        gmt_create datetime(6),
        id bigint not null auto_increment,
        creator varchar(255),
        jar_file_path varchar(255),
        name varchar(255) not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_plugin_param (
        type tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        plugin_metadata_id bigint not null,
        field varchar(100) not null,
        param_value varchar(8126),
        primary key (id),
        check ((type>=0))
    ) engine=InnoDB;

    create table hzb_push_metrics (
        id bigint not null auto_increment,
        monitor_id bigint,
        time bigint,
        metrics varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_sop_schedule (
        id bigint not null auto_increment,
        conversation_id bigint not null comment 'Conversation ID to push results to',
        sop_name varchar(64) not null comment 'Name of the SOP skill to execute',
        sop_params varchar(1024) comment 'SOP execution parameters in JSON format',
        cron_expression varchar(64) not null comment 'Cron expression for scheduling',
        enabled bit(1) default 1 comment 'Whether the schedule is enabled',
        last_run_time datetime comment 'Last execution time',
        next_run_time datetime comment 'Next scheduled execution time',
        creator varchar(64) comment 'Creator of this record',
        modifier varchar(64) comment 'Last modifier',
        gmt_create datetime default current_timestamp comment 'Create time',
        gmt_update datetime default current_timestamp on update current_timestamp comment 'Update time',
        primary key (id)
    ) engine=InnoDB;

    create table hzb_status_page_component (
        config_state tinyint not null,
        method tinyint not null,
        state tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        org_id bigint,
        labels varchar(4096),
        creator varchar(255),
        description varchar(255),
        modifier varchar(255),
        name varchar(255) not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_status_page_history (
        abnormal integer,
        normal integer,
        state tinyint not null,
        unknowing integer,
        uptime float(53),
        component_id bigint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        timestamp bigint,
        creator varchar(255),
        modifier varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_status_page_incident (
        state tinyint not null,
        end_time bigint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        org_id bigint,
        start_time bigint,
        creator varchar(255),
        modifier varchar(255),
        name varchar(255) not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_status_page_incident_component_bind (
        component_id bigint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        incident_id bigint,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_status_page_incident_content (
        state tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        incident_id bigint,
        timestamp bigint,
        creator varchar(255),
        message TEXT,
        modifier varchar(255),
        primary key (id)
    ) engine=InnoDB;

    create table hzb_status_page_org (
        state tinyint not null,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        color varchar(255),
        creator varchar(255),
        description varchar(255) not null,
        feedback varchar(255),
        home varchar(255) not null,
        logo varchar(255) not null,
        modifier varchar(255),
        name varchar(255) not null,
        primary key (id)
    ) engine=InnoDB;

    create table hzb_tag (
        type tinyint,
        gmt_create datetime(6),
        gmt_update datetime(6),
        id bigint not null auto_increment,
        tag_value varchar(2048),
        creator varchar(255),
        description varchar(255),
        modifier varchar(255),
        name varchar(255) not null,
        primary key (id),
        check ((type<=3) and (type>=0))
    ) engine=InnoDB;


    create index idx_message_conversation_id
       on hzb_ai_message (conversation_id);

    create index idx_alert_define_id
       on hzb_alert_define_monitor_bind (alert_define_id);

    create index idx_monitor_id
       on hzb_alert_define_monitor_bind (monitor_id);

    alter table hzb_alert_group
       add constraint unique_group_key unique (workspace_id, group_key);

    create index idx_alert_group_workspace
       on hzb_alert_group (workspace_id);

    create index idx_name
       on hzb_alert_group_converge (name);

    alter table hzb_alert_single
       add constraint unique_fingerprint unique (workspace_id, fingerprint);

    create index idx_alert_single_workspace
       on hzb_alert_single (workspace_id);

    alter table hzb_collector
       add constraint uk_hzb_collector_name unique (name);

    create index idx_collector_monitor_collector
       on hzb_collector_monitor_bind (collector);

    create index idx_collector_monitor_monitor_id
       on hzb_collector_monitor_bind (monitor_id);





    create index idx_hzb_history_instance
       on hzb_history (instance);

    create index idx_hzb_history_app
       on hzb_history (app);

    create index idx_hzb_history_metrics
       on hzb_history (metrics);

    create index idx_hzb_history_metric
       on hzb_history (metric);

    alter table hzb_metrics_favorite
       add constraint uk_hzb_metrics_favorite unique (creator, monitor_id, metrics_name);

    create index idx_hzb_monitor_app
       on hzb_monitor (app);

    create index idx_hzb_monitor_instance
       on hzb_monitor (instance);

    create index idx_hzb_monitor_name
       on hzb_monitor (name);

    create index index_monitor_bind
       on hzb_monitor_bind (biz_id);

    create index index_monitor_bin
       on hzb_monitor_bind (monitor_id);

    create index idx_hzb_param_monitor_id
       on hzb_param (monitor_id);

    alter table hzb_param
       add constraint uk_hzb_param_monitor_field unique (monitor_id, field);

    create index idx_hzb_plugin_param_plugin_metadata_id
       on hzb_plugin_param (plugin_metadata_id);

    alter table hzb_plugin_param
       add constraint uk_hzb_plugin_param_metadata_field unique (plugin_metadata_id, field);

    create index idx_push_metrics_monitor_id
       on hzb_push_metrics (monitor_id);

    create index idx_push_metrics_time
       on hzb_push_metrics (time);

    create index idx_schedule_conversation_id
       on hzb_sop_schedule (conversation_id);

    create index idx_schedule_enabled_next
       on hzb_sop_schedule (enabled, next_run_time);

    create index index_incident_component
       on hzb_status_page_incident_component_bind (incident_id);

    create index idx_incident_component_component_id
       on hzb_status_page_incident_component_bind (component_id);

    alter table hzb_ai_message
       add constraint fk_hzb_ai_message_conversation
       foreign key (conversation_id)
       references hzb_ai_conversation (id);

    alter table hzb_plugin_item
       add constraint fk_hzb_plugin_item_metadata
       foreign key (metadata_id)
       references hzb_plugin_metadata (id);

    alter table hzb_status_page_incident_content
       add constraint fk_hzb_incident_content_incident
       foreign key (incident_id)
       references hzb_status_page_incident (id);

CREATE TABLE hzb_entity (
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

CREATE TABLE hzb_entity_identity (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity_id BIGINT NOT NULL COMMENT 'Entity ID',
    identity_type VARCHAR(32) NOT NULL COMMENT 'Identity source type',
    identity_key VARCHAR(128) NOT NULL COMMENT 'Identity key',
    identity_value VARCHAR(512) NOT NULL COMMENT 'Identity value',
    normalized_value VARCHAR(512) NOT NULL COMMENT 'Normalized identity value',
    priority INT NOT NULL DEFAULT 40 COMMENT 'Identity priority',
    primary_identity BIT(1) NOT NULL DEFAULT 0 COMMENT 'Whether primary identity',
    creator VARCHAR(64) COMMENT 'Creator',
    modifier VARCHAR(64) COMMENT 'Modifier',
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP COMMENT 'Create time',
    gmt_update DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Update time',
    UNIQUE KEY uk_hzb_entity_identity (entity_id, identity_key, normalized_value),
    INDEX idx_hzb_entity_identity_lookup (identity_key, normalized_value),
    INDEX idx_hzb_entity_identity_entity (entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE hzb_entity_monitor_bind (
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

CREATE TABLE hzb_entity_relation (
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

CREATE TABLE hzb_entity_definition_activity (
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

CREATE TABLE hzb_entity_governance_state (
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

CREATE TABLE hzb_auth_token (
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

CREATE TABLE hzb_signal_saved_view (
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

CREATE TABLE hzb_signal_dashboard_panel_draft (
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

CREATE TABLE hzb_signal_dashboard (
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

ALTER TABLE hzb_auth_token
    ADD COLUMN token_audience VARCHAR(32) NULL;
ALTER TABLE hzb_auth_token
    ADD COLUMN collector_id VARCHAR(128) NULL;
ALTER TABLE hzb_auth_token
    ADD COLUMN allowed_signals VARCHAR(64) NULL;
CREATE INDEX idx_hzb_auth_token_collector ON hzb_auth_token (collector_id);

ALTER TABLE hzb_collector ADD COLUMN runtime_config TEXT NULL;

ALTER TABLE hzb_collector ADD COLUMN instrumentation_intake TEXT NULL;

ALTER TABLE hzb_config ADD COLUMN config_revision VARCHAR(36) NULL;
UPDATE hzb_config SET config_revision = UUID() WHERE config_revision IS NULL;
ALTER TABLE hzb_config MODIFY COLUMN config_revision VARCHAR(36) NOT NULL;

CREATE TABLE hzb_monitor_metric_layout (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    creator VARCHAR(255) NOT NULL,
    application VARCHAR(128) NOT NULL,
    schema_version INT NOT NULL,
    layout_document TEXT NOT NULL,
    revision VARCHAR(64) NOT NULL,
    create_time DATETIME NOT NULL,
    update_time DATETIME NOT NULL,
    UNIQUE KEY uk_hzb_monitor_metric_layout_creator_app (creator, application)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE hzb_agent_session (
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

CREATE TABLE hzb_agent_run (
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
    batch_root_run_uid VARCHAR(64),
    batch_parent_run_uid VARCHAR(64),
    batch_segment INT,
    batch_read_only BOOLEAN,
    UNIQUE KEY uk_agent_run_uid (run_uid),
    UNIQUE KEY uk_agent_run_session_message (session_id, message_id),
    KEY idx_agent_run_session (session_id),
    KEY idx_agent_run_target (target_monitor_id, target_alert_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE hzb_agent_tool_call (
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

CREATE TABLE hzb_agent_transcript_entry (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    session_id BIGINT NOT NULL, run_id BIGINT, session_sequence BIGINT NOT NULL,
    payload_json TEXT NOT NULL, message_role VARCHAR(32) NOT NULL,
    gmt_create DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_agent_transcript_session_sequence (session_id, session_sequence),
    KEY idx_agent_transcript_run (run_id, session_sequence),
    KEY idx_agent_transcript_checkpoint (session_id, message_role, session_sequence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE hzb_agent_schedule (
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

CREATE TABLE hzb_alert_analysis_policy (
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

ALTER TABLE hzb_config MODIFY COLUMN content TEXT;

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

CREATE TABLE hzb_alert_integration_verification (
    workspace_id VARCHAR(128) NOT NULL,
    source VARCHAR(64) NOT NULL,
    status VARCHAR(16) NOT NULL,
    started_at BIGINT NOT NULL,
    verified_at BIGINT,
    PRIMARY KEY (workspace_id, source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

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
CREATE INDEX idx_agent_run_batch_root ON hzb_agent_run(batch_root_run_uid);
CREATE UNIQUE INDEX uk_agent_run_batch_parent ON hzb_agent_run(batch_parent_run_uid);
CREATE UNIQUE INDEX uk_agent_run_batch_segment ON hzb_agent_run(batch_root_run_uid, batch_segment);

-- Service assignment
CREATE TABLE hzb_service_assignment (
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
ALTER TABLE hzb_monitor ADD COLUMN workspace_id VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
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
ALTER TABLE hzb_signal_dashboard ADD COLUMN workspace_id VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
UPDATE hzb_signal_dashboard SET workspace_id = 'default' WHERE workspace_id IS NULL;
CREATE INDEX idx_hzb_signal_dashboard_workspace ON hzb_signal_dashboard(workspace_id, update_time);

-- Service map binding
CREATE TABLE IF NOT EXISTS hzb_service_map_binding (
    service_key VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    revision BIGINT NOT NULL DEFAULT 0,
    target_basis_points INTEGER,
    window_days INTEGER,
    component_id BIGINT
);

-- Otlp normalization policy
CREATE TABLE IF NOT EXISTS hzb_otlp_normalization_policy (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY,
    revision BIGINT NOT NULL,
    rules_json LONGTEXT NOT NULL
);

-- Service metric objective
ALTER TABLE hzb_service_map_binding ADD COLUMN objective_json TEXT;

-- Service objective targets
ALTER TABLE hzb_service_map_binding ADD COLUMN objective_targets_json TEXT;

-- Service objective burn rate
ALTER TABLE hzb_service_map_binding ADD COLUMN burn_rate_json TEXT;

-- Alert definition workspace
ALTER TABLE hzb_alert_define ADD COLUMN workspace_id VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
UPDATE hzb_alert_define SET workspace_id = 'default' WHERE workspace_id IS NULL;
CREATE INDEX idx_hzb_alert_define_workspace ON hzb_alert_define(workspace_id, type, id);

-- Workspace incident
CREATE TABLE hzb_workspace_incident (
    workspace_id VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    incident_key VARCHAR(36) NOT NULL,
    title VARCHAR(120) NOT NULL,
    severity VARCHAR(8) NOT NULL,
    creator VARCHAR(255) NOT NULL,
    created_at BIGINT NOT NULL,
    signal_json MEDIUMTEXT NOT NULL,
    PRIMARY KEY (workspace_id, incident_key)
);

CREATE INDEX idx_workspace_incident_created ON hzb_workspace_incident (workspace_id, created_at, incident_key);

-- Metric tag policy
CREATE TABLE hzb_metric_tag_policy (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    metric_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    revision BIGINT NOT NULL,
    policy_json TEXT NOT NULL,
    previous_json TEXT NOT NULL,
    PRIMARY KEY (workspace_id, metric_name)
);

-- Metric governance
CREATE TABLE hzb_metric_governance (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    policy_kind VARCHAR(16) NOT NULL,
    metric_key VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    metric_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    revision BIGINT NOT NULL,
    setting VARCHAR(8) NOT NULL,
    previous_setting VARCHAR(8) NOT NULL,
    PRIMARY KEY (workspace_id, policy_kind, metric_key)
);

CREATE INDEX idx_metric_governance_prefix ON hzb_metric_governance (workspace_id, policy_kind, metric_name);

-- Derived metric
CREATE TABLE hzb_derived_metric (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    metric_name VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    revision VARCHAR(36) NOT NULL,
    metric_a VARCHAR(255) NOT NULL,
    metric_b VARCHAR(255),
    formula VARCHAR(256) NOT NULL,
    PRIMARY KEY (workspace_id, metric_name)
);

-- Metric reference table
CREATE TABLE hzb_metric_reference_table (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    table_name VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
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
    cell_value VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    PRIMARY KEY (table_id, row_num, column_num),
    FOREIGN KEY (table_id) REFERENCES hzb_metric_reference_table(table_id) ON DELETE CASCADE
);

CREATE INDEX idx_metric_reference_lookup ON hzb_metric_reference_cell (table_id, column_num, cell_value);

-- Log facet catalog
CREATE TABLE hzb_log_facet_catalog (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY,
    revision BIGINT NOT NULL,
    has_aliases BOOLEAN NOT NULL,
    definitions MEDIUMTEXT NOT NULL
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
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    source_kind VARCHAR(16) NOT NULL,
    fingerprint CHAR(64) NOT NULL,
    issue_id VARCHAR(36) NOT NULL,
    PRIMARY KEY (workspace_id, source_kind, fingerprint),
    UNIQUE (issue_id)
);

-- Log archive
CREATE TABLE hzb_log_archive (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY,
    revision BIGINT NOT NULL,
    rules MEDIUMTEXT NOT NULL
);

CREATE TABLE hzb_log_archive_delivery (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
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
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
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
    records_json MEDIUMTEXT NOT NULL,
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
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY,
    revision BIGINT NOT NULL,
    pipelines MEDIUMTEXT NOT NULL
);

-- Log issue first seen
ALTER TABLE hzb_log_error_issue ADD COLUMN first_seen_ns BIGINT;

-- Log generated metrics
CREATE TABLE hzb_log_metric_policy (
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY,
    revision BIGINT NOT NULL,
    rules MEDIUMTEXT NOT NULL
);
CREATE TABLE hzb_log_metric_window (
    window_id CHAR(64) PRIMARY KEY,
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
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
    workspace_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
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
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    decision_key VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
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
