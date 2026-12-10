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
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { runRequest, runtimeShutdown } from './worker.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { humanLoginChannel } from './human-login-channel.mjs';
import { configuredOrigin } from './target-scope.mjs';
import { PrivateCommandInbox } from './private-command-inbox.mjs';
import { recordingFillCommand } from './recording-fill-channel.mjs';
import { domainReplyError } from './target-policy-codes.mjs';

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
const iterator = lines[Symbol.asyncIterator]();
const flow = {};
const workspace = new FlowWorkspace(flow);
const workspaceCommands = new Set();
// The viewer polls every 450 ms. Typing, composition and pointer events share the input allowance.
const pageRates = { view: 4, interact: 32 };
const pageCounts = { view: 0, interact: 0 };
let pageSecond = -1;
function pageRateError(action) {
  const second = Math.floor(performance.now() / 1000);
  if (second !== pageSecond) {
    pageSecond = second;
    pageCounts.view = 0;
    pageCounts.interact = 0;
  }
  const attempts = ++pageCounts[action];
  // Also bound rejected work on a persistently overrun pipe.
  if (attempts > 2 * pageRates[action]) return 'WORKSPACE_LIMIT';
  if (attempts > pageRates[action]) return 'WORKSPACE_BUSY';
}
const outputWait = new AbortController();
const closeInput = () => { outputWait.abort(); lines.close(); };
let deadline;
let rootTimer;
let idleTimer;
let humanControlled = false;
let executing = false;
let closing = false;
let closePromise;
const pageLeaseExpired = () => !(Date.now() < Math.min(deadline, flow.workspaceDeadline));
const workspaceIdleMs = Number(process.env.HERTZBEAT_BROWSER_WORKSPACE_IDLE_MS ?? 120_000);
const renewIdle = () => {
  clearTimeout(idleTimer);
  const expiresAt = Math.min(deadline, Date.now() + (humanControlled ? workspaceIdleMs : 30_000));
  flow.workspaceDeadline = expiresAt;
  idleTimer = setTimeout(stop, Math.max(1, expiresAt - Date.now()));
  return expiresAt;
};
const stop = () => { void runtimeShutdown.cancel(flow.originPolicy?.waiting
  ? 'BROWSER_TARGET_AUTHORIZATION_REQUIRED' : flow.originPolicy?.failure ?? 'RUNTIME_TIMEOUT'); };
runtimeShutdown.configure({ browser: () => flow.browser, closeInput,
  cleanup: () => workspace.close(),
  wrapResult: result => ({ kind: 'result', id: result.runId, result }) });
const close = () => {
  if (closing) return closePromise;
  closing = true;
  clearTimeout(rootTimer); clearTimeout(idleTimer);
  if (executing || runtimeShutdown.stopping || process.stdout.writableNeedDrain) return closePromise = runtimeShutdown.cancel();
  closeInput(); process.stdin.destroy();
  const watchdog = setTimeout(() => process.exit(124), 2400);
  closePromise = Promise.allSettled([
    Promise.resolve().then(() => workspace.close()), Promise.resolve().then(() => flow.browser?.close()),
  ]).then(results => { if (results.some(value => value.status === 'rejected')) process.exitCode = 1; })
    .finally(() => clearTimeout(watchdog));
  return closePromise;
};
const send = value => {
  if (!closing && !runtimeShutdown.stopping && inbox.connected) return process.stdout.write(`${JSON.stringify(value)}\n`);
};
const sendWorkspace = async (id, reply) => {
  // Leave waiting commands in the bounded inbox while the Collector drains the current frame.
  if (send({ kind: 'workspace', id, ...reply }) === false) await once(process.stdout, 'drain', { signal: outputWait.signal });
};
const modelKeys = ['MIDSCENE_MODEL_BASE_URL', 'MIDSCENE_MODEL_API_KEY', 'MIDSCENE_MODEL_NAME', 'MIDSCENE_MODEL_FAMILY', 'MIDSCENE_MODEL_PROTOCOL', 'HERTZBEAT_MODEL_OWNER', 'HERTZBEAT_MODEL_WORKSPACE'];
const inbox = new PrivateCommandInbox(iterator, { control: async command => {
  if (!['domainPending', 'domainApply', 'domainReset'].includes(command.type)) return false;
  const value = command.binding;
  const binding = value && Object.keys(value).sort().join(',') === 'contextId,deadline,leaseId'
    && [value.leaseId, value.contextId].every(id => /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id ?? ''))
    && Number.isSafeInteger(value.deadline) ? { leaseId: value.leaseId, contextId: value.contextId, deadline: value.deadline } : undefined;
  try {
    const limit = flow.originPolicy?.capability.mode === 'managed-target-v1' ? 524_288 : 96 * 1024;
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(command.id ?? '') || !binding || Buffer.byteLength(JSON.stringify(command)) > limit
        || !deadline || binding.deadline !== deadline) throw new Error('DOMAIN_INVALID');
    if (Date.now() >= deadline) throw new Error('DOMAIN_EXPIRED');
    send({ kind: command.type, id: command.id, ...await workspace.domainCommand(command) });
  } catch (error) {
    const code = error?.code ?? error?.message;
    send({ kind: command.type, id: command.id, ...(binding ? { binding } : {}),
      errorCode: domainReplyError(code),
      ...(['TARGET_OBSERVATION_GENERATION_INVALID', 'TARGET_OBSERVATION_METADATA_INVALID',
        'TARGET_OBSERVATION_SNAPSHOT_CHANGED', 'PUBLIC_WITHOUT_BROWSER_PURPOSE', 'PUBLIC_DOCUMENT_PIN',
        'PRIVATE_WITHOUT_BROWSER_PURPOSE'].includes(error?.diagnostic) ? { diagnostic: error.diagnostic } : {}) });
  }
  return true;
}, onDisconnect: () => { void close(); } });
const read = () => inbox.read();
try {
  if (!Number.isSafeInteger(workspaceIdleMs) || workspaceIdleMs < 1000 || workspaceIdleMs > 300_000) throw new Error('INVALID_WORKSPACE_IDLE');
  for (let command; (command = await read());) {
    if (closing || !inbox.connected) break;
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(command.id ?? '')) throw new Error('INVALID_COMMAND');
    if (command.type === 'close') break;
    if (command.type === 'recordingFill') {
      await recordingFillCommand(command, workspace, { read, send, admit: () => {
        if (!humanControlled || !deadline || command.deadline !== deadline || pageLeaseExpired()
            || executing || runtimeShutdown.stopping || !inbox.connected) return false;
        // A lost acknowledgement cannot cause a second fill of the same form.
        if (workspaceCommands.has(command.id)) throw new Error('RECORDING_FILL_UNCONFIRMED');
        if (workspaceCommands.size >= 256) return false;
        workspaceCommands.add(command.id);
        return true;
      } });
      continue;
    }
    if (command.type === 'sessionSnapshot') {
      try {
        if (Object.keys(command).some(key => !['id', 'type', 'deadline', 'readyText'].includes(key))
            || !deadline || command.deadline !== deadline || Date.now() >= deadline || runtimeShutdown.stopping) {
          throw new Error('INVALID_DEADLINE');
        }
        if (workspaceCommands.has(command.id) || workspaceCommands.size >= 256) throw new Error('WORKSPACE_COMMAND_REJECTED');
        workspaceCommands.add(command.id);
        const storageState = await workspace.workspaceState({ readyText: command.readyText });
        if (runtimeShutdown.stopping || Date.now() >= deadline || flow.rootDeadline !== deadline) throw new Error('INVALID_DEADLINE');
        send({ kind: 'sessionSnapshot', id: command.id, storageState });
      } catch (error) {
        const allowed = new Set(['INVALID_DEADLINE', 'WORKSPACE_COMMAND_REJECTED', 'AUTH_SUCCESS_NOT_CONFIRMED',
          'SESSION_STATE_LIMIT', 'SESSION_SNAPSHOT_REJECTED']);
        send({ kind: 'sessionSnapshot', id: command.id,
          error: allowed.has(error?.message) ? error.message : 'SESSION_SNAPSHOT_REJECTED' });
      }
      continue;
    }
    if (command.type === 'keepalive') {
      if (!deadline || command.deadline !== deadline || Date.now() >= deadline) {
        send({ kind: 'keepalive', id: command.id, error: 'INVALID_DEADLINE' });
        continue;
      }
      try {
        await workspace.renewConnection();
        if (runtimeShutdown.stopping) break;
        if (Date.now() >= deadline) {
          send({ kind: 'keepalive', id: command.id, error: 'INVALID_DEADLINE' });
          continue;
        }
        send({ kind: 'keepalive', id: command.id, leaseExpiresAt: renewIdle() });
      } catch (error) { send({ kind: 'keepalive', id: command.id, error: error.message }); }
      continue;
    }
    if (command.type === 'workspace') {
      if (!deadline || command.deadline !== deadline || Date.now() >= deadline) throw new Error('INVALID_DEADLINE');
      const ephemeral = humanControlled && flow.manualOnly === true && flow.workspaceTransport === 'screenshot'
        && (command.action === 'view' || command.action === 'interact');
      const leaseBound = ephemeral || command.action === 'reattachRecording';
      if (leaseBound && pageLeaseExpired()) { stop(); break; }
      if (ephemeral) {
        const error = pageRateError(command.action);
        if (error) {
          await sendWorkspace(command.id, { error });
          if (error === 'WORKSPACE_LIMIT') break;
          continue;
        }
      }
      // Reject repeats instead of retrying potentially completed clicks after a lost reply.
      if (workspaceCommands.has(command.id)) {
        await sendWorkspace(command.id, { error: 'WORKSPACE_COMMAND_REJECTED' });
        continue;
      }
      // Direct input is already fenced by its live lease, frame and sequence in WorkspaceInteraction.
      const countsTowardLimit = !ephemeral && command.action !== 'frame';
      if (countsTowardLimit && workspaceCommands.size >= 256) {
        await sendWorkspace(command.id, { error: 'WORKSPACE_LIMIT' });
        break;
      }
      if (countsTowardLimit) workspaceCommands.add(command.id);
      let result;
      try { result = await workspace.command(command); }
      catch (error) { result = { error: error.message }; }
      if (leaseBound && pageLeaseExpired()) { stop(); break; }
      if (closing || runtimeShutdown.stopping || !inbox.connected) break;
      if (!result.error) {
        if (command.action === 'take') humanControlled = true;
        if (command.action === 'release') humanControlled = false;
      }
      await sendWorkspace(command.id, { ...result, leaseExpiresAt: result.error ? undefined : renewIdle() });
      continue;
    }
    if (command.type !== 'execute' || !command.request?.task?.phase) throw new Error('INVALID_COMMAND');
    if (!inbox.connected) throw new Error('runtime_cancelled');
    try {
      workspace.assertExecutable(command.request.task);
      if ((flow.manualOnly || command.request.task.manualOnly === true) && command.model != null
        && (typeof command.model !== 'object' || Array.isArray(command.model) || Object.keys(command.model).length)) {
        throw new Error('WORKSPACE_MANUAL_ONLY');
      }
    }
    catch (error) { send({ kind: 'error', id: command.id, error: error.message }); continue; }
    clearTimeout(idleTimer);
    if (!deadline) {
      if (!Number.isSafeInteger(command.deadline) || command.deadline <= Date.now() || command.deadline - Date.now() > 3_600_000) throw new Error('INVALID_DEADLINE');
      deadline = command.deadline;
      flow.rootDeadline = deadline;
      rootTimer = setTimeout(stop, deadline - Date.now());
    }
    if (command.deadline !== deadline || Date.now() >= deadline) throw new Error('INVALID_DEADLINE');
    const request = command.request;
    request.timeoutMs = Math.min(request.timeoutMs, deadline - Date.now());
    for (const key of modelKeys) {
      delete process.env[key];
      if (typeof command.model?.[key] === 'string') process.env[key] = command.model[key];
    }
    for (const prefix of ['MIDSCENE_MODEL', 'MIDSCENE_INSIGHT_MODEL', 'MIDSCENE_PLANNING_MODEL']) {
      process.env[`${prefix}_RETRY_COUNT`] = '0';
      process.env[`${prefix}_TIMEOUT`] = String(Math.max(1000, request.timeoutMs - 1000));
    }
    const exchange = async (kind, data) => {
      send({kind,id:command.id,...data});
      const response = await read();
      if (response?.id !== command.id || response.error) throw new Error('credential_release_denied');
      return response;
    };
    const timer = setTimeout(stop, request.timeoutMs + 1000);
    executing = true;
    let result;
    try { result = await workspace.execute(() => runRequest(request, {flow,
      rootDeadline: deadline, domainBootstrap: command.domainBootstrap,
      ackBootstrap: reply => send({ kind: 'domainBootstrap', id: command.id, ...reply }),
      humanRequired: (page, config) => humanLoginChannel(page, config, {flow,read,send,id:command.id,deadline,commands:workspaceCommands}),
      releaseCredential: identity => exchange('credential', identity),
      saveSession: async storageState => {
        const reply = await exchange('session', {origin:configuredOrigin(request.task.url),storageState});
        if(reply.saved !== true)throw new Error('session_save_failed');
      },
    }), request.task); } finally { executing = false; }
    clearTimeout(timer);
    for (const key of modelKeys) delete process.env[key];
    if (runtimeShutdown.stopping) break;
    send({kind:'result',id:command.id,result});
    if (result.status !== 'PASSED' && result.failureKind !== 'BUSINESS_ASSERTION_FAILURE') break;
    renewIdle();
  }
} catch { if (!runtimeShutdown.stopping) send({kind:'error',error:'BROWSER_FLOW_PROTOCOL_ERROR'}); }
finally {
  clearTimeout(rootTimer);
  clearTimeout(idleTimer);
  await close();
  lines.close();
  process.stdin.destroy();
}
