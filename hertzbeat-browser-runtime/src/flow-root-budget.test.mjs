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
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
async function exercise(commands, { direct = false, viewDuration = 0, slowOutput = false } = {}) {
  const entry = new URL('./flow-worker.mjs', import.meta.url).href;
  const script = `
    import {registerHooks} from 'node:module';
    const state=globalThis.proof={commands:${JSON.stringify(commands)},direct:${direct},viewDuration:${viewDuration},
      now:1000,timers:new Map(),serial:0,results:[],requests:[],actions:[],cancels:[],stopping:false};
    Date.now=()=>state.now;
    Object.defineProperty(globalThis,'performance',{value:{now:()=>state.now}});
    globalThis.setTimeout=(fn,ms)=>{const id=++state.serial;state.timers.set(id,{fn,at:state.now+ms});return id;};
    globalThis.clearTimeout=id=>state.timers.delete(id);
    const write=process.stdout.write.bind(process.stdout);
    process.stdout.write=line=>{
      const reply=JSON.parse(line);
      state.results.push(reply);
      if (${slowOutput} && reply.id==='slow-view') {
        setImmediate(()=>{
          state.actionsAtDrain=state.actions.slice();
          process.stdout.emit('drain');
        });
        return false;
      }
      return true;
    };
    const modules={
      'node:readline': 'export const createInterface=()=>({close(){},[Symbol.asyncIterator](){return {};}});',
      './private-command-inbox.mjs': \`export class PrivateCommandInbox{connected=true;async read(){const s=globalThis.proof;const item=s.commands.shift();if(item?.advance){s.now+=item.advance;for(const [id,t] of [...s.timers])if(t.at<=s.now){s.timers.delete(id);t.fn();}return this.read();}return item;}}\`,
      './worker.mjs': \`const s=globalThis.proof;
        export const runtimeShutdown={configure(){},get stopping(){return s.stopping},async cancel(code){if(!s.stopping){s.stopping=true;s.cancels.push(code??'NONE');}}};
        export async function runRequest(request,{flow,rootDeadline}){
          s.requests.push({timeout:request.timeoutMs,root:rootDeadline});
          if(s.direct) Object.assign(flow,{manualOnly:true,ready:true,workspaceTransport:'screenshot'});
          return {status:'PASSED'};
        }\`,
      './flow-workspace.mjs': \`export class FlowWorkspace {
        assertExecutable(){} async close(){} async renewConnection(){} async execute(fn){return fn();}
        async command(command){
          const s=globalThis.proof;
          s.actions.push(command.action);
          if(command.action==='view' || command.action==='reattachRecording') s.now+=s.viewDuration;
          return {};
        }
      }\`,
      './human-login-channel.mjs': 'export function humanLoginChannel(){throw Error("UNEXPECTED_LOGIN");}',
      './recording-fill-channel.mjs': 'export function recordingFillCommand(){throw Error("UNEXPECTED_RECORDING_FILL");}',
      './target-scope.mjs': 'export const configuredOrigin=()=>{throw Error("UNEXPECTED_TARGET");};',
      './target-policy-codes.mjs': 'export const domainReplyError=()=>{throw Error("UNEXPECTED_DECISION_ERROR");};'
    };
    registerHooks({resolve(name,context,next){if(context.parentURL===${JSON.stringify(entry)} && name!=='node:events'){if(!(name in modules))throw Error('UNREVIEWED_IMPORT '+name);return {url:'data:text/javascript,'+encodeURIComponent(modules[name]),shortCircuit:true};}return next(name,context);}});
    await import(${JSON.stringify(entry)});
    const {results,requests,actions,actionsAtDrain,cancels}=state;
    write(JSON.stringify({results,requests,actions,actionsAtDrain,cancels}));
  `;
  const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script], { timeout: 5000,
    env: { PATH: process.env.PATH, LANG: 'C' } });
  return JSON.parse(stdout);
}
const open = deadline => ({ id: 'open', type: 'execute', deadline,
  request: { timeoutMs: 5000, task: { phase: 'open' } } });
const close = { id: 'close', type: 'close' };
test('actual flow protocol clamps action time to original root after cold-start time', async () => {
  const value = await exercise([{ advance: 1200 }, open(3000), close]);
  assert.deepEqual(value.requests, [{ timeout: 800, root: 3000 }]);
});
test('actual flow protocol rejects changing a latched root instead of extending it', async () => {
  const value = await exercise([open(3000), { ...open(4000), id: 'second' }, close]);
  assert.equal(value.requests.length, 1);
  assert.equal(value.results.at(-1).error, 'BROWSER_FLOW_PROTOCOL_ERROR');
});
test('actual flow idle keepalive cannot extend original root and root expiry cancels', async () => {
  const value = await exercise([open(3000), { advance: 500 }, { id: 'keep', type: 'keepalive', deadline: 3000 },
    { advance: 1500 }, close]);
  assert.equal(value.results.find(v => v.kind === 'keepalive').leaseExpiresAt, 3000);
  assert.deepEqual(value.cancels, ['RUNTIME_TIMEOUT']);
});
test('already expired root never invokes the fake action', async () => {
  const value = await exercise([{ advance: 2000 }, open(3000), close]);
  assert.deepEqual(value.requests, []);
  assert.equal(value.results[0].error, 'BROWSER_FLOW_PROTOCOL_ERROR');
});

const workspace = (action, id, deadline) => ({ type: 'workspace', action, id, deadline });

// Exercise the real worker loop and its post-admission accounting with an injected clock and command sink.
test('an admitted Direct worker polls 300 frames, accepts sequenced input and still stops recording', async () => {
  const deadline = 181_000;
  const commands = [open(deadline), workspace('take', 'take', deadline), workspace('record', 'record', deadline)];
  for (let poll = 1; poll <= 300; poll++) commands.push({ advance: 450 }, workspace('view', 'view-' + poll, deadline));
  for (let sequence = 1; sequence <= 300; sequence++) {
    commands.push({ advance: 40 }, { ...workspace('interact', 'input-' + sequence, deadline), frameId: 'frame',
      interaction: { type: 'key', key: 'Tab', sequence, leaseId: 'page-lease' } });
  }
  commands.push(workspace('stop', 'stop', deadline), close);
  const { results, actions, cancels } = await exercise(commands, { direct: true });
  const failed = results.find(reply => reply.error);
  assert.equal(failed?.error, undefined, failed?.id);
  assert.equal(actions.filter(action => action === 'view').length, 300);
  assert.equal(actions.filter(action => action === 'interact').length, 300);
  assert.equal(actions.at(-1), 'stop');
  assert.deepEqual(results.at(-1), { kind: 'workspace', id: 'stop', leaseExpiresAt: deadline });
  assert.deepEqual(cancels, []);
});

test('frame and input bursts have separate rates, retain control slots and refill with the clock', async () => {
  const deadline = 10_000;
  const cmd = (action, id) => workspace(action, id, deadline);
  const commands = [open(deadline), cmd('take', 'take')];
  for (let i = 1; i <= 5; i++) commands.push(cmd('view', 'view-' + i));
  for (let i = 1; i <= 33; i++) commands.push(cmd('interact', 'input-' + i));
  commands.push(cmd('take', 'retake'), cmd('view', 'same-window'), { advance: 1000 },
    cmd('view', 'refilled-view'), cmd('interact', 'refilled-input'), cmd('stop', 'stop'), close);
  const { results, actions } = await exercise(commands, { direct: true });
  assert.deepEqual(results.filter(reply => reply.error), ['view-5', 'input-33', 'same-window'].map(id =>
    ({ id, kind: 'workspace', error: 'WORKSPACE_BUSY' })));
  assert.equal(actions.filter(action => action === 'view').length, 5);
  assert.equal(actions.filter(action => action === 'interact').length, 33);
  assert.equal(results.at(-1).id, 'stop');
});

for (const [action, limit] of [['view', 4], ['interact', 32]]) {
  test(`persistent ${action} overrun terminates after a bounded number of rejections`, async () => {
    const deadline = 5000;
    const burst = Array.from({ length: limit * 2 + 2 }, (_, i) => workspace(action, 'burst-' + i, deadline));
    const { results, actions } = await exercise([open(deadline), workspace('take', 'take', deadline), ...burst, close], { direct: true });
    assert.equal(actions.filter(value => value === action).length, limit);
    assert.equal(results.filter(reply => reply.error === 'WORKSPACE_BUSY').length, limit);
    assert.deepEqual(results.at(-1), { kind: 'workspace', id: 'burst-' + limit * 2, error: 'WORKSPACE_LIMIT' });
  });
}

test('only held Direct traffic gets the page allowance and durable IDs remain reserved', async () => {
  const deadline = 200_000;
  const cmd = (action, id) => workspace(action, id, deadline);
  const stops = Array.from({ length: 255 }, (_, i) => cmd('stop', 'stop-' + i));
  for (const [direct, start] of [[false, [cmd('take', 'take')]], [true, []], [true, [cmd('take', 'take'), cmd('release', 'release')]]]) {
    const controls = Array.from({ length: 256 - start.length }, (_, i) => cmd('stop', 'control-' + i));
    const { results } = await exercise([open(deadline), ...start, ...controls, cmd('view', 'over-limit'), close], { direct });
    assert.deepEqual(results.at(-1), { kind: 'workspace', id: 'over-limit', error: 'WORKSPACE_LIMIT' });
  }
  const { results } = await exercise([open(deadline), cmd('take', 'take'), ...stops, cmd('view', 'take'),
    cmd('view', 'live'), cmd('stop', 'overflow'), close], { direct: true });
  assert.equal(results.find(reply => reply.id === 'take' && reply.error)?.error, 'WORKSPACE_COMMAND_REJECTED');
  assert.equal(results.at(-2).id, 'live');
  assert.equal(results.at(-2).error, undefined);
  assert.deepEqual(results.at(-1), { kind: 'workspace', id: 'overflow', error: 'WORKSPACE_LIMIT' });
});

for (const action of ['view', 'reattachRecording']) test(`a late ${action} cannot publish or renew beyond the root or idle deadline`, async () => {
  for (const [deadline, viewDuration] of [[2000, 1000], [300_000, 120_000]]) {
    const { results, cancels } = await exercise([open(deadline), workspace('take', 'take', deadline),
      workspace(action, 'late', deadline), close], { direct: true, viewDuration });
    assert.deepEqual(cancels, ['RUNTIME_TIMEOUT']);
    assert.equal(results.some(reply => reply.id === 'late'), false);
  }
});

test('a slow frame consumer drains before another view or stop is dispatched', async () => {
  const deadline = 10_000;
  const { actionsAtDrain, actions } = await exercise([open(deadline), workspace('take', 'take', deadline),
    workspace('view', 'slow-view', deadline), workspace('view', 'another', deadline), workspace('stop', 'stop', deadline), close],
  { direct: true, slowOutput: true });
  assert.deepEqual(actionsAtDrain, ['take', 'view']);
  assert.deepEqual(actions, ['take', 'view', 'view', 'stop']);
});
