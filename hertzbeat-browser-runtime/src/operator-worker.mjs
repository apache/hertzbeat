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
import { OperatorSession } from './operator-session.mjs';
import { PrivateCommandInbox } from './private-command-inbox.mjs';
import { domainReplyError } from './target-policy-codes.mjs';
for (const method of ['debug', 'info', 'log', 'warn', 'error']) console[method] = () => {};
const session = new OperatorSession();
let exiting = false;
async function close() {
  if (exiting) return; exiting = true;
  const watchdog = setTimeout(() => process.exit(124), 2400);
  try { await session.close(); clearTimeout(watchdog); process.exit(0); }
  catch { clearTimeout(watchdog); process.exit(1); }
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
setTimeout(close, 10 * 60 * 1000).unref();
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = value => {
  if (!exiting && inbox.connected) process.stdout.write(`${JSON.stringify(value)}\n`);
};
const inbox = new PrivateCommandInbox(lines[Symbol.asyncIterator](), { control: async request => {
  if (!['domainPending', 'domainApply', 'domainReset'].includes(request.type)) return false;
  try {
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(request.id ?? '') || Buffer.byteLength(JSON.stringify(request)) > 524_288) throw new Error('DOMAIN_INVALID');
    const result = await session.domainCommand(request);
    send({ id: request.id, ok: true, domainReply: { id: request.id, kind: request.type, ...result } });
  } catch (error) {
    const code = error?.code ?? error?.message;
    const errorCode = domainReplyError(code);
    const value = request.binding;
    const binding = value && Object.keys(value).sort().join(',') === 'contextId,deadline,leaseId'
      ? { leaseId: value.leaseId, contextId: value.contextId, deadline: value.deadline } : undefined;
    send({ id: request.id, ok: false, error: errorCode,
      domainReply: { id: request.id, kind: request.type, ...(binding ? { binding } : {}), errorCode } });
  }
  return true;
}, onDisconnect: () => { void close(); } });
let opened = false;
try {
  for (let request; (request = await inbox.read());) {
    try {
      if (exiting || !inbox.connected) break;
      const limit = request.type === 'open' && request.domainBootstrap ? 524_288 : 16_384;
      if (!/^[a-zA-Z0-9-]{1,64}$/.test(request.id ?? '') || Buffer.byteLength(JSON.stringify(request)) > limit) throw new Error('INVALID_OPERATOR_INPUT');
      let domainReply;
      if (!opened) {
        if (request.type !== 'open') throw new Error('OPERATOR_UNAVAILABLE');
        const deadline = request.domainBootstrap?.binding?.deadline;
        if (Number.isSafeInteger(deadline) && deadline > Date.now() && deadline - Date.now() <= 3_600_000) setTimeout(close, deadline - Date.now()).unref();
        domainReply = await session.open(request.config, request.domainBootstrap); opened = true;
      }
      const result = request.type === 'open' ? {} : await session.command(request);
      send({ id: request.id, ok: true, ...result,
        ...(domainReply ? { domainReply: { id: request.id, kind: 'domainBootstrap', ...domainReply } } : {}) });
    } catch (failure) {
      const code = /^[A-Z_]{1,64}$/.test(failure?.message ?? '') ? failure.message : 'OPERATOR_UNAVAILABLE';
      send({ id: request?.id, ok: false, error: code });
    }
  }
} finally { await close(); }
