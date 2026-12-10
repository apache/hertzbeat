/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { validateSession } from './auth-session.mjs';
import { validateLogin } from './login.mjs';
import { semanticStep } from './semantic-step.mjs';
import { isBrowserAssertion, normalizeBrowserAssertion } from './browser-assertion.mjs';

export const PROTOCOL_VERSION = 2;
export const MAX_BROWSER_STEPS = 12;
export const MAX_RECORDED_ACTIONS = MAX_BROWSER_STEPS - 1;
const MAX_TEXT = 500;
const MAX_TIMEOUT_MS = 120_000;

export function validateRequest(request) {
  if (!request || ![1, PROTOCOL_VERSION].includes(request.protocolVersion) || typeof request.runId !== 'string'
      || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(request.runId)) {
    throw new Error('invalid_request');
  }
  const task = request.task;
  if (!task || typeof task.id !== 'string' || task.id.length > 128) throw new Error('invalid_task');
  const start = new URL(task.url);
  if (!['http:', 'https:'].includes(start.protocol) || start.username || start.password) {
    throw new Error('invalid_target_url');
  }
  if (!Number.isSafeInteger(request.timeoutMs) || request.timeoutMs < 1_000 || request.timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error('invalid_timeout');
  }
  if (!Array.isArray(task.steps) || (task.steps.length < 1 && !['open', 'login', 'ready'].includes(task.phase)) || task.steps.length > MAX_BROWSER_STEPS) {
    throw new Error('invalid_steps');
  }
  if (task.replayProfile !== undefined && (request.protocolVersion !== PROTOCOL_VERSION
    || task.replayProfile !== 'authorized-site-v1')) throw new Error('invalid_task');
  const phase = task.phase;
  if (phase !== undefined && !['open', 'login', 'ready', 'check'].includes(phase)) throw new Error('invalid_task');
  if (task.manualOnly !== undefined && typeof task.manualOnly !== 'boolean') throw new Error('invalid_task');
  if (task.readyText !== undefined && (typeof task.readyText !== 'string' || task.readyText.length > 500)) throw new Error('invalid_task');
  for (const key of ['readySelector', 'readyRequestPath']) {
    if (task[key] !== undefined && (typeof task[key] !== 'string' || task[key].length > 500)) throw new Error('invalid_task');
  }
  if (task.readyRequestPath && (!task.readyRequestPath.startsWith('/') || /[?#]/.test(task.readyRequestPath))) throw new Error('invalid_task');
  const steps = task.steps.map((step) => normalizeStep(step, request.protocolVersion));
  return { protocolVersion: PROTOCOL_VERSION, runId: request.runId,
    configRevision: typeof request.configRevision === 'string' ? request.configRevision.slice(0, 64) : 'legacy',
    task: { id: task.id, url: start.href, steps, phase, ...(task.replayProfile ? { replayProfile: task.replayProfile } : {}), manualOnly: task.manualOnly === true, readyText: task.readyText ?? '', readySelector: task.readySelector ?? '', readyRequestPath: task.readyRequestPath ?? '', login: validateLogin(task.login, start.href), session: validateSession(task.session, start.href), cache: normalizeCache(task.cache) } };
}

function normalizeStep(step, version) {
  if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error('unsupported_step');
  if (isBrowserAssertion(step.type)) return normalizeBrowserAssertion(step, version);
  if (step.locator !== undefined || step.navigation !== undefined || step.type === 'navigate'
    || step.sourceOrigin !== undefined || step.navigationOrigin !== undefined) {
    if (version !== PROTOCOL_VERSION) throw new Error('unsupported_step');
    try { return semanticStep(step); } catch { throw new Error('unsupported_step'); }
  }
  const type = String(step.type ?? '');
  const target = version === 1 ? step.expectation : step.target;
  const allowed = ['wait', 'tap', 'input', 'assert', 'extract'].includes(type);
  if (!allowed || typeof target !== 'string' || !target.trim() || target.length > MAX_TEXT) {
    throw new Error('unsupported_step');
  }
  if (type === 'input') {
    if (typeof step.value !== 'string' || !step.value.length || step.value.length > MAX_TEXT) {
      throw new Error('unsupported_step');
    }
    return { type, target: target.trim(), value: step.value };
  }
  if (Object.hasOwn(step, 'value')) throw new Error('unsupported_step');
  return { type, target: target.trim() };
}

export function safeArtifactName(runId) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(runId)) throw new Error('invalid_run_id');
  return `${runId}.png`;
}

function normalizeCache(cache) {
  if (cache === undefined || cache === null) return undefined;
  if (cache.mode !== 'read-only-locators'
    || typeof cache.workflowRef !== 'string' || !/^[a-f0-9-]{36}@[1-9][0-9]{0,8}$/.test(cache.workflowRef)
    || typeof cache.nodeId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(cache.nodeId)) throw new Error('invalid_locator_cache');
  return { mode: cache.mode, workflowRef: cache.workflowRef, nodeId: cache.nodeId };
}

/** Bind replay authority to the flow open command, never to a later check/client flag. */
export function bindReplayProfile(task, flow) {
  if (!flow || !task.phase) return;
  if (task.phase === 'open') {
    if (Object.hasOwn(flow, 'replayProfile') && flow.replayProfile !== task.replayProfile) throw new Error('invalid_task');
    flow.replayProfile = task.replayProfile;
    return;
  }
  if (task.replayProfile !== undefined && task.replayProfile !== flow.replayProfile
    || task.phase === 'check' && task.replayProfile !== flow.replayProfile) throw new Error('invalid_task');
  if (flow.replayProfile !== undefined) task.replayProfile = flow.replayProfile;
}
