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
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('separate invocation processes isolate cookies and close on cancellation or root deadline between commands', async () => {
  let visits = 0;
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/owner') { res.end(req.headers.cookie ?? 'missing'); return; }
    const owner = ++visits;
    res.setHeader('Set-Cookie', `owner=${owner}; Path=/; SameSite=Lax`);
    res.end('<h1>Ready</h1><button onclick="fetch(\'/owner\').then(r=>r.text()).then(t=>document.querySelector(\'p\').textContent=t)">Read owner</button><p></p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const directory = await mkdtemp(join(tmpdir(), 'hb-flow-wire-'));
  const workers = [];
  const start = lifetime => {
    const child = spawn(process.execPath, [new URL('./flow-worker.mjs', import.meta.url).pathname], {
      env: { ...process.env, HERTZBEAT_BROWSER_ADAPTER:'deterministic-test', HERTZBEAT_BROWSER_ARTIFACT_DIR:directory }, stdio:['pipe','pipe','ignore'] });
    workers.push(child);
    const closed = once(child, 'close').then(() => Date.now());
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    const deadline = Date.now() + lifetime;
    return {child, closed, deadline, async command(phase, steps=[]) {
      const id = randomUUID();
      child.stdin.write(JSON.stringify({id,type:'execute',deadline,request:{protocolVersion:2,runId:id,timeoutMs:5000,task:{id:'1',url,phase,steps}}})+'\n');
      const line = await lines.next();
      assert(!line.done,'worker must return a result');
      const reply = JSON.parse(line.value);
      assert.equal(reply.id,id);
      assert.equal(reply.kind,'result');
      return reply.result;
    }};
  };
  try {
    const first = start(20000), second = start(20000);
    assert.equal((await first.command('open')).status,'PASSED');
    assert.equal((await second.command('open')).status,'PASSED');
    for (const [worker,owner] of [[first,1],[second,2]]) {
      assert.equal((await worker.command('ready')).status,'PASSED');
      const result = await worker.command('check',[{type:'tap',target:'Read owner'},{type:'wait',target:`owner=${owner}`},{type:'assert',target:`owner=${owner}`}]);
      assert.equal(result.status,'PASSED');
    }
    first.child.kill('SIGTERM');
    second.child.stdin.end();
    await Promise.all([first.closed,second.closed]);
    // One fixed root includes cold process/browser startup; do not renew it after open.
    // The action itself retains its original 5000ms request allowance, clamped by the root.
    // Deterministic short-root/expiry contracts live in flow-root-budget.test.mjs.
    const idle = start(8000);
    const idleResult = await idle.command('open');
    assert.equal(idleResult.status,'PASSED',JSON.stringify(idleResult));
    assert(Date.now() < idle.deadline, 'open must finish before the original root expires');
    const closedAt = await Promise.race([idle.closed,new Promise((_,reject)=>setTimeout(()=>reject(new Error('root deadline did not close idle worker')),Math.max(1,idle.deadline-Date.now()+3000)).unref())]);
    assert(closedAt >= idle.deadline, 'idle root must not expire early');
    assert(closedAt <= idle.deadline + 3000, 'original root plus unchanged cleanup grace bounds exit');
  } finally {
    for(const child of workers)if(child.exitCode===null)child.kill('SIGKILL');
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  }
});
