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

import type { LaunchTarget } from './instrumentation-v2-contract';

export const applications = new Map([
  ['go_ebpf_preview', ''],
  ['python_django_zero_code', 'manage.py'],
  ['python_flask_zero_code', 'app.py'],
  ['java_java_jar_zero_code', 'application.jar'],
  ['java_spring_boot_zero_code', 'application.jar'],
  ['nodejs_nodejs_zero_code', 'app.js'],
  ['nodejs_express_zero_code', 'app.js'],
  ['php_php_generic_zero_code', 'application.php'],
  ['php_laravel_zero_code', 'application.php'],
  ['dotnet_aspnet_core_zero_code', 'Application.dll']
]);

const host = {
  direct: [],
  script: ['script'],
  systemd: ['unit'],
  tomcat: ['serverHome'],
  jboss: ['serverHome'],
  pm2: ['processName'],
  npm: ['npmScript'],
  flask: ['module'],
  gunicorn: ['module'],
  fpm: ['unit'],
  apache: ['unit'],
  artisan: [],
  queue: [],
  sample: [],
  integrate: [],
  fresh: [],
  merge: [],
  docker: ['image'],
  compose: ['composeService'],
  kubernetes: ['deployment', 'kubeNamespace', 'container']
} as const;

export type LaunchMode = keyof typeof host;
export type LaunchField = (typeof host)[LaunchMode][number] | 'vectorInput' | 'logTag' | 'cmakeTarget';
export type LaunchDraft = { launch?: LaunchMode; entrypoint?: string; example?: boolean } & Partial<
  Record<LaunchField, string>
>;

const sdk = new Set(['go_go_generic_sdk', 'cpp_sdk', 'rust_sdk', 'swift_sdk', 'ruby_sdk', 'elixir_sdk']);
const collectors = new Set([
  'opentelemetry_collector',
  'logstash',
  'fluent_bit',
  'fluentd',
  'syslog',
  'vector',
  'nginx'
]);

export function launchModes(id = '', environment?: string): LaunchMode[] {
  if (!id || id === 'go_ebpf_preview') return [];
  if (id.startsWith('hertzbeat_') || collectors.has(id)) return ['fresh', 'merge'];
  if (!applications.has(id) && !sdk.has(id) && id !== 'generic_generic_sdk_preview') return [];
  if (environment === 'kubernetes') return ['kubernetes'];
  if (environment === 'docker') return ['docker', 'compose'];
  if (sdk.has(id)) return ['integrate', 'sample', 'script', 'systemd'];
  return hostModes(id);
}

function hostModes(id: string): LaunchMode[] {
  if (id.startsWith('java_')) return ['direct', 'script', 'systemd', 'tomcat', 'jboss'];
  if (id.startsWith('nodejs_')) return ['direct', 'npm', 'pm2', 'script', 'systemd'];
  if (id.startsWith('python_'))
    return id.includes('flask') ? ['direct', 'flask', 'gunicorn', 'script'] : ['direct', 'gunicorn', 'script'];
  if (id.startsWith('php_'))
    return id.includes('laravel')
      ? ['direct', 'artisan', 'queue', 'fpm', 'apache', 'script']
      : ['direct', 'fpm', 'apache', 'script'];
  if (id.startsWith('dotnet_') || id.startsWith('generic_')) return ['direct', 'script', 'systemd'];
  return [];
}

export function launchMode(id: string | undefined, draft: LaunchDraft | undefined, environment?: string) {
  const options = launchModes(id, environment);
  return !draft?.example && draft?.launch && options.includes(draft.launch) ? draft.launch : options[0];
}

export function selectLaunch(draft: LaunchDraft | undefined, mode: LaunchMode): LaunchDraft {
  return { ...draft, launch: mode, example: false };
}

export function launchFields(id: string | undefined, mode?: LaunchMode): readonly LaunchField[] {
  if (mode === 'integrate' && id === 'cpp_sdk') return ['cmakeTarget'];
  if (mode === 'merge' && id === 'vector') return ['vectorInput'];
  if (mode === 'merge' && (id === 'fluent_bit' || id === 'syslog')) return ['logTag'];
  return mode ? host[mode] : [];
}

export function needsEntry(mode?: LaunchMode) {
  return !mode || mode === 'direct' || mode === 'docker' || mode === 'compose';
}

export function launchTarget(id: string, draft?: LaunchDraft, environment?: string): LaunchTarget | undefined {
  const mode = launchMode(id, draft, environment);
  if (!mode || mode === 'direct' || mode === 'sample' || mode === 'fresh') return;
  const [key] = launchFields(id, mode);
  const result: LaunchTarget = { mode };
  if (key) result.target = launchValue(key, draft);
  if (mode === 'kubernetes') {
    result.namespace = launchValue('kubeNamespace', draft);
    result.container = launchValue('container', draft);
  }
  return result;
}

export const launchDefaults: Partial<Record<LaunchField, string>> = {
  script: 'start.sh',
  npmScript: 'start',
  kubeNamespace: 'default'
};
const launchValue = (key: LaunchField, draft?: LaunchDraft) => draft?.[key] ?? launchDefaults[key] ?? '';

const path = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const name = /^[A-Za-z][A-Za-z0-9._-]{0,62}$/;
const dns = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const image =
  /^(?:[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]{1,5})?\/)?(?:[a-z0-9]+(?:[._-]+[a-z0-9]+)*\/)*[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?::[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127})?$/;
const wsgi = /^[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*:[a-zA-Z_][a-zA-Z0-9_]*$/;

const checks: Record<LaunchField, (value: string) => boolean> = {
  cmakeTarget: value => /^[A-Za-z0-9_][A-Za-z0-9_.+-]{0,126}$/.test(value),
  script: value => path.test(value),
  serverHome: value => value.startsWith('/') && path.test(value.slice(1)),
  unit: value => /^[A-Za-z0-9][A-Za-z0-9._@-]{0,90}\.service$/.test(value),
  module: value => wsgi.test(value),
  image: value => image.test(value),
  npmScript: value => /^[A-Za-z][A-Za-z0-9:._-]{0,62}$/.test(value),
  processName: value => name.test(value) && value !== 'all',
  vectorInput: value => name.test(value) && !value.startsWith('hertzbeat'),
  logTag: value => name.test(value),
  composeService: value => name.test(value),
  container: value => dns.test(value),
  deployment: value => dns.test(value),
  kubeNamespace: value => dns.test(value)
};

export function validLaunchField(key: LaunchField, value: string) {
  return Boolean(value) && value.length <= 256 && checks[key](value);
}

function introductoryNote(mode: string, source: string) {
  if (mode === 'merge') return 'merge.' + source;
  if (mode === 'integrate') return 'integrate.' + (source === 'swiftRelay' ? 'swift' : source);
  if (
    ['script', 'systemd'].includes(mode) &&
    ['ruby', 'elixir', 'swift', 'swiftRelay', 'cpp', 'rust', 'go'].includes(source)
  )
    return 'instrumented';
  if (mode === 'script' && ['django', 'flask'].includes(source)) return 'python';
  if (mode === 'systemd' && source === 'dotnet') return 'dotnet';
  return 'help.' + mode;
}

export function isSdkProject(id: string, mode?: string) {
  return mode === 'integrate' || (id === 'go_go_generic_sdk' && (mode === 'docker' || mode === 'compose'));
}

export function launchAdvice(id: string, source: string, parameters?: LaunchDraft, environment?: string) {
  const launch = launchTarget(id, parameters, environment);
  if (!launch) return;
  const { mode, target } = launch;
  const intro = introductoryNote(mode, source);
  const check = ['merge', 'kubernetes', 'compose', 'docker', 'pm2', 'integrate', 'tomcat', 'jboss'].includes(mode)
    ? mode
    : ['systemd', 'apache', 'fpm'].includes(mode)
      ? 'systemd'
      : 'script';
  const project = isSdkProject(id, mode);
  return { mode, target, intro, check, project, source };
}
