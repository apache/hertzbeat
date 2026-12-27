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

// Synthetic bodies shaped like the corresponding entity, system settings and integration contracts.
const entity = {
  entity: {
    id: 7,
    type: 'service',
    name: 'checkout',
    displayName: 'Checkout',
    environment: 'prod',
    status: 'healthy',
    owner: 'sre',
    source: 'manual',
    lifecycle: 'production',
    tier: 'tier1',
    system: 'commerce',
    labels: { region: 'east' },
    tags: ['critical'],
    gmtUpdate: '2026-07-23T12:00:00'
  },
  identities: [],
  monitorBinds: [],
  relations: []
};

const webhook = {
  source: 'webhook',
  displayNameKey: 'alert.integration.source.webhook',
  iconKey: 'hertzbeat',
  readiness: 'ready',
  limitations: []
};

const deployment = {
  observedAt: '2026-08-09T01:00:00Z',
  managementDatabase: { kind: 'h2', configured: true, source: 'ui_managed', restartRequired: false },
  greptimeDatabase: { kind: 'greptime', configured: true, source: 'environment', restartRequired: false },
  applyMode: 'managed_write',
  maintenanceMode: 'active',
  topology: 'single_node',
  migration: { allowed: true, blockedBy: null, maintenanceAdmission: 'use_current', activeOperationId: null }
};

const host = {
  id: null,
  app: 'website',
  name: { 'en-US': 'Host', 'zh-CN': '主机' },
  field: 'host',
  type: 'host',
  required: true,
  defaultValue: null,
  placeholder: 'example.test',
  range: null,
  limit: null,
  options: null,
  keyAlias: null,
  valueAlias: null,
  depend: null,
  hide: false
};

export const configurationBodies: Record<string, unknown> = {
  '/api/agent/sessions': { content: [], totalElements: 0, totalPages: 0, number: 0, size: 50 },
  '/api/agent/model-providers/options': [],
  '/api/agent/model-providers/configurations': {
    activeProviderUid: null,
    defaultModelConfigured: false,
    providers: []
  },
  '/api/apps/website/params': [
    host,
    {
      ...host,
      name: { 'en-US': 'HTTPS', 'zh-CN': '启用HTTPS' },
      field: 'ssl',
      type: 'boolean',
      placeholder: null
    }
  ],
  '/api/entities/7': entity,
  '/api/entities/7/detail': {
    entity,
    monitorSummary: { totalBoundMonitors: 0 },
    boundMonitors: [],
    topologyNeighbors: []
  },
  '/api/alerts/integrations': {
    items: [{ ...webhook, verification: { status: 'unverified', startedAt: null, verifiedAt: null } }]
  },
  '/api/alerts/integrations/webhook': {
    ...webhook,
    method: 'POST',
    ingressPath: '/api/alerts/report',
    payloadShape: 'single_alert',
    requiredHeaders: { Authorization: 'Bearer {token}' },
    requiredFields: ['labels', 'content', 'status', 'startAt'],
    steps: [
      'alert.integration.webhook.step.create_token',
      'alert.integration.webhook.step.configure_request',
      'alert.integration.webhook.step.verify_alert'
    ],
    snippets: ['{"status":"firing"}'],
    acknowledgement: 'alert.integration.ack.accepted_for_processing'
  },
  '/api/config/email': { status: 'missing', revision: 'missing', config: null },
  '/api/config/sms': { status: 'missing', revision: 'missing', config: null },
  '/api/config/deployment': deployment,
  '/api/config/public-access': { publicBaseUrl: null, serverOtlpHttpEndpoint: null, serverOtlpGrpcEndpoint: null },
  '/api/config/system': { locale: 'en_US', timeZoneId: 'UTC', theme: 'light-ops' },
  '/api/config/timezones': [{ zoneId: 'UTC', offset: 'UTC+00:00', displayName: 'UTC' }],
  '/api/config/oss': { type: 'DATABASE', config: null, configuredSecrets: [] },
  '/api/logs/archives': { workspace: 'default', destination: null, policy: { revision: 0, rules: [], deliveries: {} } },
  '/api/status/page/org': {
    id: 7,
    name: 'Checkout',
    description: 'Service status',
    home: '/',
    logo: '/logo.svg',
    feedback: null,
    color: '#5b6fd8',
    state: 0,
    creator: 'operator'
  }
};
