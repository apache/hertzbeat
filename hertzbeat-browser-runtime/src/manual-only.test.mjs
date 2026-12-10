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
import { FlowWorkspace } from './flow-workspace.mjs';
import { validateRequest } from './protocol.mjs';
import { runRequest } from './worker.mjs';

const request = (phase, extra = {}) => ({protocolVersion:2,runId:'manual-only-contract',timeoutMs:1000,
  task:{id:'1',url:'http://127.0.0.1:18765/',phase,steps:[],manualOnly:true,...extra}});

test('private manual-only task survives normalization and rejects invalid flags', () => {
  assert.equal(validateRequest(request('open')).task.manualOnly, true);
  assert.throws(() => validateRequest(request('open',{manualOnly:'true'})), /invalid_task/);
});

test('manual-only page can never execute after readiness, including when later task drops the flag', async () => {
  const flow = {manualOnly:true,ready:true,browser:{},url:'http://127.0.0.1:18765/',page:{isClosed:()=>false}};
  const workspace = new FlowWorkspace(flow);
  await assert.rejects(workspace.execute(async () => assert.fail('must not run')), /WORKSPACE_MANUAL_ONLY/);
  const result = await runRequest(request('check',{steps:[{type:'assert',target:'Never execute'}],manualOnly:false}),{flow});
  assert.equal(result.status,'REJECTED');
  assert.equal(result.failureKind,'WORKSPACE_MANUAL_ONLY');
  assert.equal(result.modelRequestsUsed,0);
  assert.equal(flow.manualOnly,true);
});

test('manual-only native take skips the whole-page credential prohibition', async () => {
  let taken=0;
  const page={isClosed:()=>false,frames:()=>[{locator:()=>({count:async()=>1})}],mouse:{up:async()=>{}},keyboard:{up:async()=>{}}};
  const flow={manualOnly:true,ready:true,page,desktop:{take:async()=>{taken++;return {provider:'neko'};},close:async()=>{}}};
  let policyCreated=0;
  const workspace=new FlowWorkspace(flow,{privacyGuard:()=>{policyCreated++;throw new Error('manual scope must not install whole-page policy');}});
  assert.equal((await workspace.command({action:'take'})).desktop.provider,'neko');
  assert.equal(taken,1);
  assert.equal(policyCreated,0);
  await workspace.close();
});

test('manual-only bootstrap rejects login, replay, cache, late upgrades, and repeated readiness', async () => {
  const { manualOnlyBootstrap } = await import('./manual-only.mjs');
  assert.equal(manualOnlyBootstrap({},request('open').task),true);
  const flow={manualOnly:true,browser:{}};
  assert.equal(manualOnlyBootstrap(flow,request('ready',{manualOnly:false}).task),true);
  for (const [state,task] of [
    [flow,request('login').task],
    [flow,request('check',{steps:[{type:'assert',target:'No replay'}]}).task],
    [flow,request('ready',{login:{mode:'manual'}}).task],
    [flow,request('ready',{session:{}}).task],
    [flow,request('ready',{cache:{mode:'readwrite'}}).task],
    [{...flow,ready:true},request('ready').task],
    [{browser:{}},request('ready').task],
  ]) assert.equal(manualOnlyBootstrap(state,task),false);
});
