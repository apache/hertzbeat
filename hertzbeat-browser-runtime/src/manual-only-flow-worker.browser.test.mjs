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

test('private worker latches manual-only through native take, capture, release and refused model execution',
  {skip:process.platform!=='linux'||!process.env.HERTZBEAT_BROWSER_NEKO_BINARY,timeout:20000},async()=>{
  let modelRequests=0;
  const server=createServer((request,response)=>{
    if(request.url==='/model'){modelRequests++;response.writeHead(500).end();return;}
    response.setHeader('Content-Type','text/html');
    response.end('<label>Password<input type="password"></label><button>Sign in</button>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}/`;
  const directory=await mkdtemp(join(tmpdir(),'hb-manual-wire-'));
  const env={...process.env,HERTZBEAT_BROWSER_ARTIFACT_DIR:directory,HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT:'neko',
    MIDSCENE_MODEL_BASE_URL:url+'model',MIDSCENE_MODEL_API_KEY:'synthetic-not-used',MIDSCENE_MODEL_NAME:'synthetic'};
  delete env.HERTZBEAT_BROWSER_NEKO_HTTP_PORT;delete env.HERTZBEAT_BROWSER_NEKO_MEDIA_PORT;
  const child=spawn(process.execPath,[new URL('./flow-worker.mjs',import.meta.url).pathname],{env,stdio:['pipe','pipe','ignore']});
  const closed=once(child,'close');
  const lines=createInterface({input:child.stdout});
  const iterator=lines[Symbol.asyncIterator]();
  const deadline=Date.now()+15000;
  const send=async command=>{
    const id=randomUUID();child.stdin.write(JSON.stringify({...command,id,deadline})+'\n');
    const next=await iterator.next();assert(!next.done,'worker must reply');
    assert(!next.value.includes('synthetic-not-used'));
    const reply=JSON.parse(next.value);assert.equal(reply.id,id);return reply;
  };
  const execute=(phase,extra={},model)=>send({type:'execute',model,request:{protocolVersion:2,runId:randomUUID(),timeoutMs:5000,
    task:{id:'1',url,phase,steps:[],manualOnly:true,...extra}}});
  const workspace=action=>send({type:'workspace',action});
  try{
    assert.equal((await execute('open',{}, {MIDSCENE_MODEL_API_KEY:'synthetic-not-used'})).error,'WORKSPACE_MANUAL_ONLY');
    const open=await execute('open');assert.equal(open.result.status,'PASSED');assert.equal(open.result.modelRequestsUsed,0);
    assert.equal((await execute('ready',{manualOnly:false})).result.status,'PASSED');
    assert.equal((await workspace('take')).desktop.provider,'neko');
    assert.equal((await workspace('record')).desktop.provider,'neko');
    assert.deepEqual((await workspace('stop')).steps,[]);
    assert.equal((await workspace('release')).error,undefined);
    for(const phase of ['check','login','ready']){
      assert.equal((await execute(phase,{manualOnly:false,steps:phase==='check'?[{type:'assert',target:'Never execute'}]:[]})).error,'WORKSPACE_MANUAL_ONLY');
    }
    assert.equal(modelRequests,0);
    child.stdin.end();assert.equal((await closed)[0],0);
  }finally{
    child.stdin.end();if(child.exitCode===null)child.kill('SIGTERM');
    await closed;lines.close();await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});
  }
});
