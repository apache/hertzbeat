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
import { createServer } from 'node:http';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runRequest } from './worker.mjs';

async function fixture(action){
  let submissions=0,releases=0;
  const server=createServer((request,response)=>{
    if(request.method==='POST'){submissions++;response.writeHead(500).end();return;}
    response.setHeader('Content-Type','text/html');
    response.end(request.url==='/slow'
      ? '<main>Loading</main><script>setTimeout(()=>{document.body.innerHTML="<h1>Synthetic workspace</h1>"},350)</script>'
      : request.url==='/challenge'
        ? '<h1>Synthetic workspace</h1><label>Verification<input autocomplete="one-time-code"></label>'
        : '<h1>Synthetic workspace</h1>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const artifactDir=await mkdtemp(join(tmpdir(),'hb-session-recovery-'));
  const previous=process.env.HERTZBEAT_BROWSER_ADAPTER;
  process.env.HERTZBEAT_BROWSER_ADAPTER='deterministic-test';
  const storageState={cookies:[{name:'synthetic-auth',value:'synthetic-cache',domain:'127.0.0.1',path:'/',
    expires:Math.floor(Date.now()/1000)+3600,httpOnly:true,secure:false,sameSite:'Lax'}],origins:[]};
  const request=(path,phase)=>({protocolVersion:2,runId:randomUUID(),timeoutMs:3000,
    task:{id:'1',url:origin+path,phase,steps:phase==='open'||phase==='ready'?[]:[{type:'assert',target:'Synthetic workspace'}],
      login:{origin,mode:'manual',deferred:true,releaseToken:randomUUID(),usernameLabel:'Account',passwordLabel:'Password',submitLabel:'Sign in',readyText:'Synthetic workspace'},
      session:{loginUrl:origin+path,readyText:'Synthetic workspace',releaseToken:randomUUID(),storageState}}});
  const options={artifactDir,releaseCredential:async()=>{releases++;return {username:'synthetic-account',password:'synthetic-password'};}};
  try{await action({request,options,counts:()=>({submissions,releases})});}
  finally{
    if(previous===undefined)delete process.env.HERTZBEAT_BROWSER_ADAPTER;else process.env.HERTZBEAT_BROWSER_ADAPTER=previous;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(artifactDir,{recursive:true,force:true});
  }
}

test('cached SPA authentication waits for deterministic readiness without releasing a password',async()=>{
  await fixture(async({request,options,counts})=>{
    const result=await runRequest(request('/slow'),options);
    assert.equal(result.status,'PASSED',result.failureKind);
    assert(result.steps.some(step=>step.type==='session-reuse'));
    assert.deepEqual(counts(),{submissions:0,releases:0});
    assert.equal(result.modelRequestsUsed,0);
    assert(!JSON.stringify(result).includes('storageState'));
  });
});

test('a verified cached open can proceed directly to ready and check on the same Page',async()=>{
  await fixture(async({request,options,counts})=>{
    const flow={};
    try{
      assert.equal((await runRequest(request('/fast','open'),{...options,flow})).status,'PASSED');
      const page=flow.page,context=flow.context;
      const ready=request('/fast','ready');delete ready.task.login;
      const result=await runRequest(ready,{...options,flow});
      assert.equal(result.status,'PASSED',result.failureKind);
      const check=request('/fast','check');delete check.task.login;
      assert.equal((await runRequest(check,{...options,flow})).status,'PASSED');
      assert.equal(flow.page,page);assert.equal(flow.context,context);
      assert.deepEqual(counts(),{submissions:0,releases:0});
    }finally{await flow.browser?.close();}
  });
});

test('a visible OTP challenge invalidates cached readiness even when its old ready heading remains',async()=>{
  await fixture(async({request,options,counts})=>{
    const value=request('/challenge');delete value.task.login;
    const result=await runRequest(value,options);
    assert.equal(result.failureKind,'AUTH_REQUIRED');
    assert.equal(result.modelRequestsUsed,0);
    assert.deepEqual(counts(),{submissions:0,releases:0});
  });
});
