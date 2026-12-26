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

import type { Page } from '@playwright/test';

const signals = { logs: 'supported', traces: 'supported', metrics: 'supported' };
const recipe = 'java_spring_boot_zero_code';
const jar = 'java_java_jar_zero_code';
const catalog = {
  schemaVersion: 2,
  groups: [{ id: 'applications', labelKey: 'instrumentation.v2.directory.group.applications' }],
  sources: [
    {
      id: 'java',
      iconKey: 'java',
      groupIds: ['applications'],
      sourceKind: 'application',
      support: 'supported',
      signals,
      recipeIds: [jar, recipe],
      labelKey: 'instrumentation.v2.directory.source.java',
      descriptionKey: 'instrumentation.v2.directory.source.java_description'
    }
  ],
  recipes: [jar, recipe].map(id => ({
    id,
    language: 'java',
    framework: id === recipe ? 'spring_boot' : 'java_jar',
    method: 'zero_code',
    labelKey: 'instrumentation.v2.recipe.' + id,
    environments: ['vm', 'docker'],
    platforms: ['linux_amd64', 'linux_arm64'],
    preview: false,
    kind: 'application',
    signals,
    components: [],
    blocksPreview: ['command']
  }))
};

export async function installInstrumentation(page: Page) {
  await page.route('**/api/instrumentation/catalog', route => route.fulfill({ json: { code: 0, data: catalog } }));
  await page.route('**/api/instrumentation/intake-profiles', route =>
    route.fulfill({
      json: { code: 0, data: { schemaVersion: 2, status: 'unconfigured', profiles: [] } }
    })
  );
}

export async function configureJavaService(page: Page) {
  await page.getByRole('button', { name: /^Java(?:\s|$)/i }).click();
  await page.getByRole('button', { name: /Spring Boot/i }).click();
  await page
    .getByRole('button', { name: /主机|VM|virtual machine/i })
    .first()
    .click();
  await page.getByRole('button', { name: /继\s*续|Continue/i }).click();
}

export async function installMonitorHistory(page: Page) {
  const monitor = {
    id: 7,
    jobId: null,
    name: 'Example',
    app: 'website',
    instance: 'example',
    status: 1,
    type: 0,
    scrape: null,
    intervals: 60,
    scheduleType: 'interval',
    cronExpression: null,
    labels: null,
    annotations: null,
    description: null,
    creator: null,
    modifier: null,
    gmtCreate: null,
    gmtUpdate: null
  };
  const groups = [
    { name: 'summary', fields: [{ name: 'responseTime', unit: 'ms', type: 0, label: false }] },
    { name: 'network', fields: ['received', 'sent'].map(name => ({ name, unit: 'B', type: 0, label: false })) }
  ];
  const metrics = groups.map(group => ({
    name: group.name,
    visible: true,
    fields: group.fields.map(({ name, ...field }) => ({ field: name, ...field }))
  }));
  // Resolve the sample on the page clock so replaying a fixed window also freezes its readout.
  const time = await page.evaluate(() => Date.now() - 30_000);
  const sample = { origin: '27', mean: null, median: null, min: null, max: null, time };
  let favorite = false;
  await page.route('**/api/**', async route => {
    const { pathname: path, searchParams } = new URL(route.request().url());
    const realtime = groups.find(group => path === `/api/monitor/7/metrics/${group.name}`);
    let data: unknown;
    if (path === '/api/monitor/7') data = { monitor, params: [], collector: null, grafanaDashboard: null, metrics: [] };
    else if (path.startsWith('/api/i18n/'))
      data = {
        'monitor.app.website.metrics.summary': 'Summary',
        'monitor.app.website.metrics.summary.metric.responseTime': 'Response Time',
        'monitor.app.website.metrics.network': 'Network',
        'monitor.app.website.metrics.network.metric.received': 'Received',
        'monitor.app.website.metrics.network.metric.sent': 'Sent'
      };
    else if (path === '/api/apps/website/define') data = { metrics };
    else if (realtime)
      data = {
        id: 7,
        app: monitor.app,
        metrics: realtime.name,
        time: sample.time,
        fields: realtime.fields,
        valueRows: [{ labels: {}, values: realtime.fields.map(() => sample) }]
      };
    else if (path === '/api/monitor/example/metric') {
      const group = groups.find(item => item.name === searchParams.get('metrics'));
      const field = group?.fields.find(item => item.name === searchParams.get('metric'));
      data = {
        instance: monitor.instance,
        app: monitor.app,
        metrics: group?.name,
        field,
        values: { origin: [sample] }
      };
    } else if (path === '/api/metrics/favorite/7') data = favorite ? ['summary'] : [];
    else if (path === '/api/metrics/favorite/7/summary') {
      favorite = route.request().method() === 'POST';
      data = null;
    } else return route.fallback();
    await route.fulfill({ json: { code: 0, data, msg: null } });
  });
}
