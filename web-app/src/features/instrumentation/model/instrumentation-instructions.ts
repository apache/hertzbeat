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

import type { GuideBlock, RenderResponse } from './instrumentation-v2-contract';
import { setupValue, type SetupDraft } from './instrumentation-setup';
import { launchMode } from './instrumentation-launch';
import { validIntakeToken } from './intake-profile';

export function materializeBlock(content: string, placeholders: string[], token: string) {
  if (!placeholders.includes('authorizationToken')) return content;
  const value = token.trim();
  if (!validIntakeToken(value)) throw new Error('Token is invalid');
  return content.replaceAll('${HERTZBEAT_TOKEN}', value);
}

const steps = new Map([
  ['hertzbeat_hybrid_collector', 'hybrid'],
  ['hertzbeat_host_metrics', 'host'],
  ['hertzbeat_prometheus', 'scrape'],
  ['hertzbeat_file_logs', 'file'],
  ['nginx', 'nginx'],
  ['opentelemetry_collector', 'collector'],
  ['opentelemetry_telemetrygen', 'quick'],
  ['vector', 'vector'],
  ['logstash', 'logstash'],
  ['fluent_bit', 'fluentBit'],
  ['fluentd', 'fluentd'],
  ['syslog', 'syslog'],
  ['java_java_jar_zero_code', 'java'],
  ['java_spring_boot_zero_code', 'spring'],
  ['nodejs_nodejs_zero_code', 'node'],
  ['nodejs_express_zero_code', 'express'],
  ['dotnet_aspnet_core_zero_code', 'dotnet'],
  ['go_go_generic_sdk', 'go'],
  ['go_ebpf_preview', 'ebpf'],
  ['python_django_zero_code', 'django'],
  ['python_flask_zero_code', 'flask'],
  ['generic_generic_sdk_preview', 'generic'],
  ['php_php_generic_zero_code', 'php'],
  ['php_laravel_zero_code', 'laravel'],
  ['ruby_sdk', 'ruby'],
  ['rust_sdk', 'rust'],
  ['elixir_sdk', 'elixir'],
  ['cpp_sdk', 'cpp'],
  ['swift_sdk', 'swift']
]);

export function sourceInstruction(recipeId: string) {
  return steps.get(recipeId) ?? 'preview';
}

export function instructionKey(guide: RenderResponse) {
  if (guide.recipeId === 'swift_sdk' && guide.intakeProfile.kind === 'external_otel_collector') return 'swiftRelay';
  return sourceInstruction(guide.recipeId);
}

const sourceFile = new Map([
  ['hybrid', 'wizard.yml'],
  ['host', 'wizard.yml'],
  ['file', 'wizard.yml'],
  ['nginx', 'wizard.yml'],
  ['scrape', 'wizard.yml'],
  ['collector', 'collector.yaml'],
  ['vector', 'vector.yaml'],
  ['logstash', 'otel-logstash.yaml'],
  ['fluentBit', 'otel-logs.yaml'],
  ['fluentd', 'otel-logs.yaml'],
  ['syslog', 'otel-logs.yaml']
]);

const sdkFile = new Map<string, [string, string]>([
  ['ruby', ['', 'checkout.rb']],
  ['cpp', ['CMakeLists.txt', 'checkout.cc']],
  ['rust', ['Cargo.toml', 'src/main.rs']],
  ['swift', ['Package.swift', 'Sources/checkout/main.swift']],
  ['elixir', ['mix.exs', 'checkout.exs']]
]);

const sampleFile = new Map([
  ['java', 'Checkout.java'],
  ['spring', 'Checkout.java'],
  ['dotnet', 'Program.cs'],
  ['go', 'cmd/application/order.go']
]);

const projectFile = new Map([
  ['ruby', 'stock_telemetry.rb'],
  ['rust', 'src/stock_telemetry.rs'],
  ['swift', 'StockTelemetry.swift'],
  ['elixir', 'lib/stock_telemetry.ex']
]);

function integrates(guide: RenderResponse, parameters?: SetupDraft) {
  return guide.recipeId === 'go_go_generic_sdk'
    ? guide.blocks.some(block => block.id === 'go_operation')
    : launchMode(guide.recipeId, parameters) === 'integrate';
}

export function fileTargets(guide: RenderResponse, parameters?: SetupDraft): Record<string, string | undefined> {
  const key = instructionKey(guide);
  const sdkKey = key === 'swiftRelay' ? 'swift' : key;
  const project = integrates(guide, parameters);
  const sdk = project ? undefined : sdkFile.get(sdkKey);
  return {
    configure_source: sourceFile.get(key),
    configure_wrapper: 'start-otel.sh',
    install_dotnet_image: 'install-otel.sh',
    merge_source: 'hertzbeat-fragment.yaml',
    configure_sender: key === 'fluentBit' ? 'fluent-bit.yaml' : 'fluentd.conf',
    configure_logstash: 'logstash.conf',
    sdk_setup: sdk?.[0],
    sdk_example: project ? projectFile.get(sdkKey) : sdk?.[1],
    start_sdk_initialization: project && key === 'go' ? 'telemetry.go' : undefined,
    cpp_header: 'hertzbeat_otel.hpp',
    example_source: sampleFile.get(key) ?? setupValue(guide.recipeId, 'entrypoint', parameters),
    example_spring: 'SpringCheckout.java',
    example_project: 'Application.csproj',
    example_main: 'cmd/application/main.go',
    example_router: 'router.php',
    install_php_extension: 'php.ini'
  };
}

// Fold only the leading ASF notice in bundled files. Keep its bytes in copies and downloads.
export function exampleNotice(block: GuideBlock) {
  const bundled = block.id.startsWith('example_') || block.id === 'cpp_install';
  if (!bundled || !block.content || block.placeholders.length) return '';
  const source = block.content;
  const comment = source.match(/^(?:\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?:#[^\n]*\n)+)\n*/)?.[0];
  return comment?.includes('Licensed to the Apache Software Foundation (ASF)') ? comment : '';
}

type PreparationTask = 'install' | 'configure' | 'start' | 'logSender' | 'probe' | 'trafficTool' | 'demo' | 'project';
function preparationTasks(blocks: GuideBlock[], project: boolean) {
  const tasks: { name: PreparationTask; blocks: GuideBlock[] }[] = [];
  for (const [index, block] of blocks.entries()) {
    const last = tasks.at(-1);
    const target = block.content ? block : blocks.slice(index + 1).find(item => item.content);
    const name = target ? preparationStep(target.id, blocks, project) : (last?.name ?? 'configure');
    if (last?.name === name) last.blocks.push(block);
    else tasks.push({ name, blocks: [block] });
  }
  return tasks;
}

function logSender(id: string, blocks: GuideBlock[]) {
  if (['configure_logstash', 'configure_sender', 'start_logstash', 'start_sender'].includes(id)) return true;
  if (id === 'create_sample' && blocks.some(item => item.id === 'start_sender')) return true;
  if (id.startsWith('merge_') && id !== 'merge_source' && id !== 'merge_pipeline') return true;
  return false;
}

function preparationStep(id: string, blocks: GuideBlock[], project: boolean): PreparationTask {
  if (project && !id.startsWith('configure_')) return 'project';
  if (id === 'start_preview_start_command') return 'probe';
  if (id === 'start_demo_target') return 'demo';
  if (id === 'install_telemetrygen' && blocks.some(item => item.id === 'start_collector' || item.id === 'merge_source'))
    return 'trafficTool';
  if (logSender(id, blocks)) return 'logSender';
  if (id.startsWith('install_') || id === 'sdk_setup' || id === 'configure_image') return 'install';
  if (id.startsWith('start_')) return 'start';
  return 'configure';
}

type Phase = 'example' | 'prepare' | 'integrate' | 'send' | 'script' | 'cleanup' | 'prerequisite';

function section(block: GuideBlock): Phase {
  const id = block.id;
  if (id === 'cpp_install') return 'prerequisite';
  if (id.startsWith('example_')) return 'example';
  if (['start_script_command', 'start_script_persistent'].includes(id)) return 'script';
  if (id.startsWith('disable_') || id.startsWith('cleanup_') || id === 'no_persistence') return 'cleanup';
  if (['start_sdk_initialization', 'start_application_startup'].includes(id)) return 'integrate';
  if (
    id.startsWith('probe_') ||
    id.startsWith('send_') ||
    ['sample_line', 'append_sample', 'sdk_run', 'start_start_command'].includes(id)
  )
    return 'send';
  return 'prepare';
}

function readingOrder({ blocks, components }: RenderResponse) {
  const sequence = blocks.filter(
    block => block.id !== 'official_source' || !components.some(component => component.sourceUrl === block.href)
  );
  // Keep the transport warning next to the first instruction that uses a credential.
  const warning = sequence.findIndex(block => block.id === 'plaintext_transport_warning');
  const firstSecret = sequence.findIndex(block => block.placeholders.includes('authorizationToken'));
  if (warning >= 0 && firstSecret > warning + 1) {
    const [notice] = sequence.splice(warning, 1);
    sequence.splice(firstSecret - 1, 0, notice!);
  }
  return sequence;
}

function groupBlocks(guide: RenderResponse, project: boolean, applicationLog: boolean) {
  const groups: Record<Phase, GuideBlock[]> = {
    prerequisite: [],
    example: [],
    prepare: [],
    integrate: [],
    send: [],
    script: [],
    cleanup: []
  };
  for (const block of readingOrder(guide)) {
    if (block.type === 'check') continue;
    if (applicationLog && ['create_sample', 'append_sample'].includes(block.id)) continue;
    const phase = section(block);
    groups[project && phase === 'integrate' ? 'prepare' : phase].push(block);
  }
  return groups;
}

export function guideSections(guide: RenderResponse, parameters: SetupDraft | undefined, fromApplication: boolean) {
  const file = guide.recipeId === 'hertzbeat_file_logs';
  const canSample = file && guide.blocks.some(block => block.id === 'create_sample');
  const applicationLog = file && (!canSample || fromApplication);
  const project = integrates(guide, parameters);
  const groups = groupBlocks(guide, project, applicationLog);
  const tasks = preparationTasks(groups.prepare, project);
  const selected = Boolean(groups.example.length && (parameters?.example || guide.recipeId === 'go_go_generic_sdk'));
  const navigation = [...(selected ? ['example'] : []), ...tasks.map(task => task.name), 'send'];
  return { canSample, applicationLog, groups, tasks, selected, navigation };
}
