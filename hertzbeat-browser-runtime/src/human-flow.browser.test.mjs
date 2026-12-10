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
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('private flow channel pauses for human authentication and continues the same cookie session', {timeout:25000}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-human-flow-'));
  const values = {account:'local-human-account', password:'local-human-password', code:'357913'};
  let loginVisits = 0;
  let authenticatedChecks = 0;
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.method === 'POST') {
      let body = ''; for await (const chunk of request) body += chunk;
      const form = new URLSearchParams(body);
      for (const [key,value] of Object.entries(values)) assert.equal(form.get(key), value);
      assert(request.headers.cookie?.includes('browser-scope=original'));
      response.writeHead(303, {'Set-Cookie':'authenticated=yes; HttpOnly; SameSite=Strict; Path=/',Location:'/workspace'});
      response.end(); return;
    }
    if (request.url === '/workspace') {
      assert(request.headers.cookie?.includes('authenticated=yes'));
      authenticatedChecks++;
      response.end('<h1>Authenticated workspace</h1><button onclick="this.textContent=\'Inspected\'">Inspect</button>'); return;
    }
    loginVisits++;
    response.setHeader('Set-Cookie','browser-scope=original; HttpOnly; SameSite=Strict; Path=/');
    response.end('<form method="post" action="/auth"><label>Account<input name="account" autocomplete="username"></label>'
      + '<label>Password<input name="password" type="password"></label><label>Code<input name="code" autocomplete="one-time-code"></label>'
      + '<button type="submit">Sign in</button></form>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const child = spawn(process.execPath,[new URL('./flow-worker.mjs',import.meta.url).pathname], {
    env:{...process.env,HERTZBEAT_BROWSER_ADAPTER:'deterministic-test',HERTZBEAT_BROWSER_ARTIFACT_DIR:directory}, stdio:['pipe','pipe','pipe']
  });
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const transcript = [];
  const deadline = Date.now()+20000;
  const send = command => child.stdin.write(JSON.stringify({deadline,...command})+'\n');
  const read = async () => { const next=await lines.next(); assert(!next.done,'worker closed early'); transcript.push(next.value); return JSON.parse(next.value); };
  const execute = phase => {
    const id=randomUUID();
    send({id,type:'execute',request:{protocolVersion:2,runId:id,configRevision:'fixture',timeoutMs:15000,
      task:{id:'1',url:origin+'/login',phase,steps:phase==='check'?[{type:'tap',target:'Inspect'},{type:'assert',target:'Inspected'}]:[],
        ...(phase==='login'?{login:{origin,mode:'manual',deferred:true,releaseToken:randomUUID(),usernameLabel:'Account',passwordLabel:'Password',submitLabel:'Sign in',readyText:'Authenticated workspace'}}:{}),
        ...(phase==='ready'?{readyText:'Authenticated workspace'}:{})}}});
  };
  const workspace = async (action,extra={}) => {
    const id=randomUUID(); send({type:'workspace',id,action,...extra});
    const reply=await read(); assert.equal(reply.kind,'workspace'); assert.equal(reply.id,id); return reply;
  };
  try {
    execute('open'); assert.equal((await read()).result.status,'PASSED');
    execute('login'); assert.equal((await read()).kind,'human');
    let reply=await workspace('take');
    const loginExpiresAt=reply.leaseExpiresAt;
    assert.deepEqual(reply.authentication.fields.map(field=>field.kind).sort(),['account','code','password']);
    assert((await workspace('frame')).frame.image.length > 100);
    for (const field of reply.authentication.fields) {
      const inputReply=await workspace('authInput',{target:field.id,value:values[field.kind]});
      assert.equal(inputReply.leaseExpiresAt,loginExpiresAt,'input must not extend the login deadline');
    }
    assert.equal((await workspace('record')).error,'WORKSPACE_SENSITIVE');
    reply=await workspace('authSubmit'); assert.equal(reply.authentication.state,'check');
    reply=await workspace('resume'); assert.equal(reply.authentication.state,'resumed');
    assert.equal((await read()).result.status,'PASSED');
    execute('ready'); assert.equal((await read()).result.status,'PASSED');
    execute('check'); reply=await read(); assert.equal(reply.result.status,'PASSED');
    assert.equal(reply.result.modelRequestsUsed,0);
    assert.equal(loginVisits,1); assert.equal(authenticatedChecks,1);
    assert(Object.values(values).every(value=>!transcript.join('\n').includes(value)));
  } finally {
    child.stdin.end(); child.kill('SIGTERM');
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  }
});
