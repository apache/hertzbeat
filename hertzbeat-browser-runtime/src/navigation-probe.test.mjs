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
import http from 'node:http';
import { execute } from './worker.mjs';
test('same worker navigates local fixture with full model config before any model transport', async () => {
 const server=http.createServer((req,res)=>res.end('<button>Run check</button>'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 Object.assign(process.env,{HERTZBEAT_BROWSER_ADAPTER:'midscene',MIDSCENE_MODEL_BASE_URL:'https://synthetic.invalid/v2',MIDSCENE_MODEL_NAME:'synthetic',MIDSCENE_MODEL_FAMILY:'qwen3.6',MIDSCENE_MODEL_API_KEY:'synthetic-only'});
 try {
  const result=await execute({protocolVersion:2,runId:'navigation-offline',timeoutMs:10000,task:{id:'1',url:`http://127.0.0.1:${server.address().port}/`,steps:[{type:'assert',target:'Run check is visible'}]}},{artifactDir:'/tmp/hertzbeat-navigation-offline',agentFactory:async()=>({aiAssert:async()=>({pass:true}),destroy:async()=>{}})});
  assert.equal(result.status,'PASSED',JSON.stringify(result));
  assert.equal(result.modelRequestsUsed,0);
 }finally{server.close();}
});

test('a slow navigation is classified before any model call and closes Chromium', async () => {
  const server = http.createServer(() => {});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, { HERTZBEAT_BROWSER_ADAPTER: 'midscene',
    MIDSCENE_MODEL_BASE_URL: 'https://synthetic.invalid/v2', MIDSCENE_MODEL_NAME: 'synthetic',
    MIDSCENE_MODEL_FAMILY: 'qwen3.6', MIDSCENE_MODEL_API_KEY: 'synthetic-only' });
  try {
    const result = await execute({ protocolVersion: 2, runId: 'slow-navigation-offline', timeoutMs: 1000,
      task: { id: '1', url: `http://127.0.0.1:${server.address().port}/`,
        steps: [{ type: 'assert', target: 'This page never finishes loading' }] } },
    { artifactDir: '/tmp/hertzbeat-navigation-offline',
      agentFactory: () => { throw new Error('Agent must not start before navigation'); } });
    assert.equal(result.failureKind, 'NAVIGATION_FAILURE');
    assert.equal(result.stage, 'NAVIGATION');
    assert.equal(result.modelRequestsUsed, 0);
    assert.equal(result.cleanupStatus, 'COMPLETE');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
