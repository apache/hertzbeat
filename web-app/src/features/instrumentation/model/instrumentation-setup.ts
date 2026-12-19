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

import type {
  GuideSetup,
  HybridSetup,
  IntakeProfile,
  IntakeTransport,
  SourceKind
} from './instrumentation-v2-contract';
import { guideTransports } from './intake-profile';
import { collectorPreflight, validLogPath } from './collector-preflight';
import {
  applications,
  isSdkProject,
  launchDefaults,
  launchFields,
  launchMode,
  launchModes,
  launchTarget,
  needsEntry,
  validLaunchField,
  type LaunchDraft,
  type LaunchField
} from './instrumentation-launch';

type SetupParameter = keyof HybridSetup | 'djangoSettingsModule';
export type SetupField = SetupParameter | 'entrypoint' | LaunchField;
export type SetupDraft = LaunchDraft &
  Partial<Record<SetupParameter, string>> & {
    trial?: { field: 'logPath' | 'metricsUrl'; value: string };
  };

const examples: Record<string, string> = {
  'application.jar': 'checkout.jar',
  'app.js': 'checkout.js',
  'application.php': 'orders.php',
  'Application.dll': 'Application.dll'
};

export function hasExample(recipeId?: string, environment?: string) {
  return environment === 'vm' && Boolean(examples[applications.get(recipeId ?? '') ?? '']);
}

function localPrometheus(id: string, parameters?: SetupDraft) {
  return id === 'hertzbeat_prometheus' && parameters?.trial?.field === 'metricsUrl' && parameters.launch !== 'merge';
}

export function isDemoRun(
  kind: SourceKind,
  recipeId: string,
  environment: string | undefined,
  parameters?: SetupDraft
) {
  return (
    kind === 'quick_start' ||
    (kind === 'existing_opentelemetry' && localPrometheus(recipeId, parameters)) ||
    (kind === 'application' &&
      environment === 'vm' &&
      (parameters?.example === true || parameters?.launch === 'sample'))
  );
}

export function hasRouteFilter(recipeId = '', parameters?: SetupDraft, environment?: string) {
  if (recipeId === 'opentelemetry_telemetrygen') return false;
  if (fields.has(recipeId)) return recipeId === 'hertzbeat_hybrid_collector';
  if (parameters?.example && hasExample(recipeId, environment)) return false;
  // The generated SDK instruments functions, and a Laravel queue worker consumes jobs without an HTTP route.
  const mode = launchMode(recipeId, parameters, environment);
  return mode !== 'sample' && mode !== 'queue' && !isSdkProject(recipeId, mode);
}

const managed: SetupField[] = ['identity', 'managerHost', 'managerPort', 'collectorIp'];
const fields = new Map<string, SetupField[]>([
  ['hertzbeat_hybrid_collector', managed],
  ['hertzbeat_host_metrics', ['intervalSeconds', ...managed]],
  ['hertzbeat_prometheus', ['metricsUrl', 'intervalSeconds', 'timeoutSeconds', ...managed]],
  ['hertzbeat_file_logs', ['logPath', 'pathProfile', ...managed]],
  ['nginx', ['requestUrl', ...managed]]
]);
const relayed = new Set(['opentelemetry_collector', 'logstash', 'fluent_bit', 'fluentd', 'syslog']);

export function forwardingCollector(recipeId = '') {
  if (fields.has(recipeId)) return 'hertzbeat_hybrid_collector';
  if (relayed.has(recipeId)) return 'opentelemetry_collector';
  return undefined;
}

const defaults: SetupDraft = {
  ...launchDefaults,
  managerPort: '1158',
  intervalSeconds: '15',
  timeoutSeconds: '5',
  pathProfile: 'application'
};

export function setupFields(id = ''): SetupField[] {
  if (id === 'python_django_zero_code') return ['entrypoint', 'djangoSettingsModule'];
  return applications.has(id) ? ['entrypoint'] : (fields.get(id) ?? []);
}

export function activeSetupFields(id: string | undefined, parameters?: SetupDraft, environment?: string): SetupField[] {
  const mode = launchMode(id, parameters, environment);
  const base = setupFields(id).filter(key => key !== 'entrypoint' || needsEntry(mode));
  return [...base.filter(key => mode !== 'merge' || !managed.includes(key)), ...launchFields(id, mode)];
}

export function sharedParameters(recipeIds: string[], previous?: SetupDraft) {
  if (!previous) return;
  const shared: SetupDraft = {};
  for (const id of recipeIds) {
    for (const field of setupFields(id)) {
      const value = previous[field];
      if (value === undefined) continue;
      if (field === 'entrypoint' && !validSetupField(id, field, { entrypoint: value })) continue;
      shared[field] = value;
    }
    if (previous.example && hasExample(id, 'vm')) shared.example = true;
    retainLaunch(id, previous, shared);
  }
  return Object.keys(shared).length ? shared : undefined;
}

function retainLaunch(id: string, previous: SetupDraft, shared: SetupDraft) {
  const mode = previous.launch;
  if (mode && ['vm', 'docker', 'kubernetes'].some(env => launchModes(id, env).includes(mode))) {
    shared.launch = mode;
    for (const key of launchFields(id, mode)) {
      const value = previous[key];
      if (value !== undefined) shared[key] = value;
    }
  }
}

export function setupValue(id: string | undefined, key: SetupField, parameters?: SetupDraft) {
  if (parameters?.trial?.field === key && parameters.launch !== 'merge') return parameters.trial.value;
  if (key === 'entrypoint') return selectedEntry(id, parameters);
  return parameters?.[key] ?? defaults[key] ?? '';
}

function selectedEntry(id: string | undefined, parameters?: SetupDraft) {
  const initial = applications.get(id ?? '') ?? '';
  return parameters?.example ? (examples[initial] ?? initial) : (parameters?.entrypoint ?? initial);
}

const validName = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
const inRange = (value: string, min: number, max: number) =>
  /^[1-9][0-9]*$/.test(value) && +value >= min && +value <= max;

function validHost(value: string) {
  if (/^[0-9.]+$/.test(value)) return validCollectorIp(value);
  return (
    value.length <= 253 &&
    value.split('.').every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))
  );
}

function validUrl(value: string) {
  if (value.length > 1024 || !/^https?:\/\/[a-zA-Z0-9.[\]:-]+(?:\/[A-Za-z0-9._~/-]*)?$/.test(value)) return false;
  try {
    const target = new URL(value);
    const host = (value.split('/')[2] ?? '').replace(/:\d+$/, '');
    return (target.hostname.startsWith('[') || validHost(host)) && target.port !== '0' && !host.endsWith(':');
  } catch {
    return false;
  }
}

function validEntrypoint(id: string | undefined, value: string) {
  const absolute = id === 'go_ebpf_preview';
  const path = absolute ? value.slice(1) : value;
  if (value.length > 256 || !/^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(path)) return false;
  if (absolute) return value.startsWith('/');
  const example = applications.get(id ?? '');
  if (!example) return false;
  return example === 'app.js' ? /\.c?js$/.test(value) : value.endsWith(example.slice(example.lastIndexOf('.')));
}

function validCollectorIp(value: string) {
  return (
    !value ||
    (/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(value) &&
      value.split('.').every(part => part === '0' || inRange(part, 1, 255)))
  );
}

export function collectorChecks(recipeId: string, parameters?: SetupDraft) {
  if (!fields.has(recipeId)) return undefined;
  const file = setupValue(recipeId, 'logPath', parameters);
  const nginx = recipeId === 'nginx';
  const path = nginx
    ? '/var/log/nginx/access.log'
    : recipeId === 'hertzbeat_file_logs' && validLogPath(file)
      ? file
      : '';
  return collectorPreflight(path, parameters?.launch === 'merge', nginx && Boolean(parameters?.requestUrl));
}

const rules: Record<SetupParameter, (value: string, parameters?: SetupDraft) => boolean> = {
  identity: validName,
  pathProfile: validName,
  managerHost: validHost,
  managerPort: value => inRange(value, 1, 65535),
  collectorIp: validCollectorIp,
  intervalSeconds: value => inRange(value, 10, 300),
  timeoutSeconds: (value, parameters) =>
    inRange(value, 1, Math.min(60, Number(parameters?.intervalSeconds ?? defaults.intervalSeconds))),
  requestUrl: value => !value || validUrl(value),
  metricsUrl: validUrl,
  djangoSettingsModule: value =>
    value.length <= 256 && !value.endsWith('.py') && /^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*$/.test(value),
  logPath: validLogPath
};

function isSetupParameter(key: SetupField): key is SetupParameter {
  return Object.hasOwn(rules, key);
}

export function validSetupField(id: string | undefined, key: SetupField, parameters?: SetupDraft) {
  const value = setupValue(id, key, parameters);
  if (key === 'entrypoint') return validEntrypoint(id, value);
  return isSetupParameter(key) ? rules[key](value, parameters) : validLaunchField(key, value);
}

export function setupReady(id: string | undefined, parameters?: SetupDraft, environment?: string) {
  return activeSetupFields(id, parameters, environment).every(key => validSetupField(id, key, parameters));
}

export function selectedTransport(
  id: string | undefined,
  profile: IntakeProfile | undefined,
  requested?: IntakeTransport
) {
  const available = guideTransports(id, profile);
  return requested && available.includes(requested) ? requested : available[0];
}

export function guideSetup(
  id: string,
  parameters?: SetupDraft,
  transport?: IntakeTransport,
  environment?: string
): GuideSetup {
  const read = (key: SetupField) => setupValue(id, key, parameters);
  const setup: GuideSetup = transport ? { transport } : {};
  const sample = (parameters?.example && hasExample(id, environment)) || localPrometheus(id, parameters);
  const launch = sample ? { mode: 'sample' } : launchTarget(id, parameters, environment);
  if (launch) setup.launch = launch;
  if (id === 'python_django_zero_code') setup.djangoSettingsModule = read('djangoSettingsModule');
  if (activeSetupFields(id, parameters, environment).includes('entrypoint')) setup.entrypoint = read('entrypoint');
  if (fields.has(id)) setup.hybrid = hybridSetup(id, read, launch?.mode === 'merge');
  return setup;
}

function hybridSetup(id: string, read: (key: SetupField) => string, merge: boolean) {
  const hybrid: HybridSetup = merge
    ? {}
    : {
        identity: read('identity'),
        managerHost: read('managerHost'),
        managerPort: Number(read('managerPort'))
      };
  if (id === 'nginx' && read('requestUrl')) hybrid.requestUrl = read('requestUrl');
  if (!merge && read('collectorIp')) hybrid.collectorIp = read('collectorIp');
  if (id === 'hertzbeat_host_metrics' || id === 'hertzbeat_prometheus')
    hybrid.intervalSeconds = Number(read('intervalSeconds'));
  if (id === 'hertzbeat_prometheus') {
    hybrid.metricsUrl = read('metricsUrl');
    hybrid.timeoutSeconds = Number(read('timeoutSeconds'));
  }
  if (id === 'hertzbeat_file_logs') {
    hybrid.logPath = read('logPath');
    hybrid.pathProfile = read('pathProfile');
  }
  return hybrid;
}
