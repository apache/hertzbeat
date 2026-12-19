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

import { useTranslation } from 'react-i18next';

import type { launchAdvice } from '../model/instrumentation-launch';
import type { GuideBlock } from '../model/instrumentation-v2-contract';
import steps from './instrumentation-instructions.module.css';

const notes: Record<string, string> = {
  go_operation: 'goOperation',
  cpp_link: 'cppLink',
  cpp_header: 'cppHeader',
  cpp_include: 'cppInclude',
  cpp_operation: 'cppOperation',
  cpp_build: 'cppBuild',
  start_script_command: 'scriptUse',
  start_script_persistent: 'scriptSave',
  configure_load: 'loadEnv',
  configure_image: 'containerBuild',
  configure_compose: 'compose',
  install_pecl: 'peclAccess',
  install_preview_install_command: 'probeBuild',
  start_preview_start_command: 'probeDirectory',
  configure_ecosystem: 'ecosystem',
  send_kubernetes: 'rollout',
  send_docker: 'dockerRun',
  merge_source: 'fragment'
};

function environmentNote(block: GuideBlock, mode?: string) {
  if (mode) return mode === 'integrate' ? 'integrateEnv' : 'saveEnv';
  if (block.language === 'bash' && block.content?.includes('export ')) return 'session';
}

function serviceNote(launch: NonNullable<ReturnType<typeof launchAdvice>>) {
  if (launch.mode === 'fpm' || launch.mode === 'apache') return 'siteUnit';
  if (launch.source === 'node' || launch.source === 'express') return 'nodeUnit';
}

function privateFileNote(launch: ReturnType<typeof launchAdvice>) {
  if (!launch) return;
  if (['node', 'express'].includes(launch.source) && ['script', 'npm', 'pm2'].includes(launch.mode))
    return 'nodePreload';
}

function noteFor(block: GuideBlock, launch: ReturnType<typeof launchAdvice>) {
  const mode = launch?.mode;
  if (block.id === 'configure_service_file' && launch) return serviceNote(launch);
  if (block.id === 'configure_private_file') return privateFileNote(launch);
  if (block.type === 'environment') return environmentNote(block, mode);
  if (mode && block.id === 'configure_launcher')
    return block.language === 'ini' ? 'dropin' : mode === 'script' ? 'insert' : 'serverInsert';
  if (launch?.project) return projectNote(block.id, launch.source);
  return notes[block.id];
}

function projectNote(id: string, source: string) {
  if (id.startsWith('sdk_')) return 'project.' + (source === 'swiftRelay' ? 'swift' : source) + '.' + id;
  if (id === 'start_sdk_initialization') return 'goFileHint';
  if (id === 'start_application_startup') return 'goMainHint';
  return notes[id];
}

function destinationNote(block: GuideBlock, launch: ReturnType<typeof launchAdvice>) {
  if (block.id !== 'configure_exporter' || block.type !== 'environment') return;
  if (block.language === 'bash') return 'singleShell';
  if (launch?.check === 'systemd' || launch?.mode === 'pm2') return 'singleProcess';
  return 'singleContainer';
}

export function StepNote({ block, launch }: { block: GuideBlock; launch: ReturnType<typeof launchAdvice> }) {
  const { t } = useTranslation();
  const phpService = launch?.mode === 'fpm' || launch?.mode === 'apache';
  const note = phpService && block.id === 'install_php_ini' ? 'webIni' : noteFor(block, launch);
  const destination = destinationNote(block, launch);
  if (!note && !destination) return null;
  return (
    <div className={steps.stepNote} data-guide-note={note ?? destination}>
      {destination && <div>{t(`instrumentation.instructions.${destination}`)}</div>}
      {note && t(`instrumentation.instructions.${note}`, { target: launch?.target })}
    </div>
  );
}
