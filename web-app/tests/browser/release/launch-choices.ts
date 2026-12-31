/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import type { LaunchTarget, Recipe } from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { chooseSenderPlatform } from '../telemetry-platform';
import { button, capture, expect, input } from './browser';
import { chooseOption } from './choose-option';
import { apps, type sourceTitles } from './sources';
import { enterService, selectRecipe, type Scope } from './wizard';

const labels: Record<string, string> = {
  script: 'Existing startup script',
  systemd: 'systemd system service',
  tomcat: 'Tomcat · setenv.sh',
  jboss: 'JBoss / WildFly',
  npm: 'npm script',
  pm2: 'PM2 · ecosystem.config.js',
  gunicorn: 'Gunicorn · WSGI',
  flask: 'Flask CLI',
  fpm: 'PHP-FPM · systemd',
  apache: 'Apache · mod_php',
  artisan: 'Laravel · artisan serve',
  queue: 'Laravel · queue worker',
  integrate: 'Add the SDK to an existing project',
  compose: 'Docker Compose',
  merge: 'Merge into existing configuration'
};
const fields: Record<string, [string, string]> = {
  cpp: ['CMake executable target', 'inventory-api'],
  script: ['Startup script path', 'bin/orders.sh'],
  systemd: ['systemd unit', 'store.service'],
  fpm: ['systemd unit', 'php8.4-fpm.service'],
  apache: ['systemd unit', 'apache2.service'],
  tomcat: ['Application server directory', '/opt/tomcat'],
  jboss: ['Application server directory', '/opt/wildfly'],
  npm: ['npm script name', 'serve:orders'],
  pm2: ['PM2 app name', 'orders'],
  gunicorn: ['WSGI entry point', 'shop.wsgi:application'],
  flask: ['WSGI entry point', 'store:app'],
  docker: ['Image name and tag', 'store/orders:1.2'],
  compose: ['Compose service', 'orders'],
  kubernetes: ['Deployment name', 'orders-api'],
  vector: ['Vector upstream component ID', 'checkout'],
  fluent_bit: ['Existing log tag', 'orders.api'],
  syslog: ['Existing log tag', 'orders']
};

async function validate(page: Page, label: string, value: string) {
  const box = input(page, label);
  await box.fill('../wrong;now');
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expect(button(page, 'Next')).toBeDisabled();
  await box.fill(value);
  await expect(box).toHaveValue(value);
  await expect(box).toHaveAttribute('aria-invalid', 'false');
}

export async function setLaunch(page: Page, mode: string, id: string) {
  if (labels[mode]) {
    const question =
      mode === 'merge'
        ? 'Collector configuration'
        : (await page.getByRole('combobox', { name: 'Project', exact: true }).count())
          ? 'Project'
          : 'How do you start the app?';
    await chooseOption(page, page.getByRole('combobox', { name: question, exact: true }), labels[mode]);
  }
  await expect(page.locator('[data-launch-mode="' + mode + '"]')).toBeVisible();
  const launch: LaunchTarget = { mode };
  const field = fields[mode === 'merge' || mode === 'integrate' ? id : mode];
  if (field) {
    const [label, value] = field;
    await validate(page, label, value);
    launch.target = value;
  }
  if (mode === 'kubernetes') {
    await validate(page, 'Kubernetes namespace', 'cluster-ns');
    await validate(page, 'Application container', 'app');
    launch.namespace = 'cluster-ns';
    launch.container = 'app';
  }
  return launch;
}

async function verifyTrialSwitch(page: Page, id: string, service: Scope) {
  if (id !== 'hertzbeat_file_logs' && id !== 'hertzbeat_prometheus') return;
  const file = id === 'hertzbeat_file_logs';
  const trial = file ? '/var/log/' + service.name + '/*.log' : 'http://127.0.0.1:19512/metrics';
  const control = button(page, file ? 'Use sample path ' + trial : 'Try a local Python 3 sample');
  const source = input(page, file ? 'Log file or pattern' : 'Prometheus metrics URL');
  const selected = page.getByRole('combobox', { name: 'Collector configuration', exact: true });
  const own = file ? '' : 'http://127.0.0.1:19502/metrics';
  if (!file) await source.fill(own);
  await control.click();
  if (!file) await control.click();
  await expect(source).toHaveValue(trial);
  await chooseOption(page, selected, 'Merge into existing configuration');
  await expect(control).toHaveCount(0);
  await expect(source).toHaveValue(own);
  if (file) await expect(button(page, 'Next')).toBeDisabled();
  await chooseOption(page, selected, 'Start with a new configuration');
  await expect(source).toHaveValue(trial);
}

async function verifyMergeFields(page: Page, id: string) {
  await expect(input(page, 'Manager host')).toHaveCount(0);
  await expect(input(page, 'Collector ID')).toHaveCount(0);
  if (id === 'hertzbeat_prometheus') await validate(page, 'Prometheus metrics URL', 'http://127.0.0.1:19502/metrics');
  if (id === 'hertzbeat_file_logs') {
    await validate(page, 'Log file or pattern', '/var/log/orders/*.log');
    await expect(page.getByText('hertzbeat-sample.log', { exact: false })).toHaveCount(0);
  }
  if (id === 'nginx') await validate(page, 'Test request URL (optional)', 'http://127.0.0.1:19503/cart');
}

function environmentOf(mode: string) {
  return mode === 'compose' || mode === 'docker' ? 'docker' : mode === 'kubernetes' ? 'kubernetes' : 'vm';
}

export async function prepareBranch(
  page: Page,
  id: keyof typeof sourceTitles,
  recipe: Recipe,
  mode: string,
  service: Scope
) {
  const choice = apps.find(option => option[3] === recipe.id)?.[2];
  const environment = environmentOf(mode);
  const deployment = { docker: 'Docker', kubernetes: 'Kubernetes', vm: 'Host / VM' }[environment];
  await selectRecipe(page, { id, ...(choice ? { choice } : {}) }, deployment);
  const platform = await chooseSenderPlatform(page);
  await enterService(page, service);
  if (mode === 'merge') await verifyTrialSwitch(page, id, service);
  const launch = await setLaunch(page, mode, id);
  if (recipe.framework === 'django') await validate(page, 'Django settings module', 'shop.settings.production');
  if (environment !== 'docker') await expect(input(page, 'Application entry file')).toHaveCount(0);
  if (mode === 'merge') await verifyMergeFields(page, id);
  await expect(button(page, 'Next')).toBeEnabled();
  await capture(page, service.name + '-parameters');
  await button(page, 'Next').click();
  return { environment, platform, launch };
}
