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

const failures=['WORKSPACE_RECORDING_UNSUPPORTED','WORKSPACE_RECORDING_LOGIN_REQUIRED',
  'WORKSPACE_RECORDING_INCOMPLETE','WORKSPACE_RECORDING_LIMIT','PAGE_LOAD_FAILED'];
function fixture({manualOnly=true,failure=failures[0],at='record',closeOnFailure=false,closeOnCancel=false,rotateOnCancel=false,rotateTokenOnCancel=false}={}){
  let closed=false,desktopClosed=0,cancelled=0;
  const descriptor={provider:'neko',sessionId:'synthetic-current',serverUrl:'http://127.0.0.1:12345',
    token:'synthetic-private-token',width:1280,height:720};
  const page={isClosed:()=>closed,frames:()=>[],mouse:{up:async()=>{}},keyboard:{up:async()=>{}}};
  const flow={manualOnly,ready:true,page,desktop:{take:async()=>descriptor,view:()=>descriptor,
    release:async()=>{},close:async()=>{desktopClosed++;}}};
  const recorder={start:async()=>{if(at==='record'){closed=closeOnFailure;throw new Error(failure);}},
    cancel:async()=>{cancelled++;closed||=closeOnCancel;if(rotateTokenOnCancel)descriptor.token='synthetic-rotated-token';if(rotateOnCancel)flow.desktop={...flow.desktop,view:()=>({...descriptor,sessionId:'new-generation'})};},
    snapshot:async()=>{closed||=closeOnFailure;return at==='frame'?{steps:[],error:failure}:{steps:[]};},
    stop:async()=>{closed||=closeOnFailure;return at==='stop'?{steps:[],error:failure}:{steps:[]};},progress:()=>({steps:[]})};
  const workspace=new FlowWorkspace(flow,{recorder,privacyGuard:()=>({start:async()=>{},stop:async()=>{}})});
  return {workspace,flow,descriptor,counts:()=>({desktopClosed,cancelled})};
}

for(const at of ['record','frame','stop'])for(const failure of failures){
  test(`manual ${at} ${failure} cancels capture and preserves the same desktop without enabling automation`,async()=>{
    const {workspace,descriptor,counts}=fixture({at,failure});
    await workspace.command({action:'take'});
    if(at!=='record')await workspace.command({action:'record'});
    const result=await workspace.command({action:at});
    assert.deepEqual(result,{desktop:descriptor,steps:[],recordingError:failure});
    assert.equal(counts().desktopClosed,0);assert(counts().cancelled>0);
    assert.deepEqual(await workspace.command({action:'frame'}),{desktop:descriptor},'capture is stopped, human control remains');
    await workspace.command({action:'release'});
    await assert.rejects(workspace.execute(async()=>assert.fail('manual scope must not execute')),/WORKSPACE_MANUAL_ONLY/);
  });
}
for(const options of [{manualOnly:false},{failure:'WORKSPACE_REMOTE_UNAVAILABLE'},
  {failure:'WORKSPACE_ACTION_UNCONFIRMED'},{closeOnFailure:true},{closeOnCancel:true},{rotateOnCancel:true},{rotateTokenOnCancel:true}]){
  test(`recording continuity rejects ${JSON.stringify(options)}`,async()=>{
    const {workspace}=fixture(options);await workspace.command({action:'take'});
    await assert.rejects(workspace.command({action:'record'}));await workspace.close();
  });
}
test('frame BUSY remains transient and does not cancel recording',async()=>{
  const {workspace,counts}=fixture({at:'frame',failure:'WORKSPACE_BUSY'});
  await workspace.command({action:'take'});await workspace.command({action:'record'});
  assert.equal((await workspace.command({action:'frame'})).recordingError,'WORKSPACE_BUSY');
  assert.equal(counts().cancelled,0);
  assert.equal((await workspace.command({action:'frame'})).recordingError,'WORKSPACE_BUSY');
  await workspace.close();
});

for(const failure of failures){
  test(`ordinary Neko frame ${failure} cannot impersonate a stopped manual recording`,async()=>{
    const {workspace,counts}=fixture({manualOnly:false,at:'frame',failure});
    await workspace.command({action:'take'});await workspace.command({action:'record'});
    await assert.rejects(workspace.command({action:'frame'}),new RegExp(failure));
    assert.equal(counts().cancelled,0,'ordinary capture does not claim the manual cancellation contract');
    await workspace.close();
  });
}

for(const failure of ['WORKSPACE_BUSY',null]){
  test(`a page closing during a ${failure??'successful'} snapshot cannot return a desktop`,async()=>{
    const {workspace}=fixture({at:'frame',failure,closeOnFailure:true});
    await workspace.command({action:'take'});await workspace.command({action:'record'});
    await assert.rejects(workspace.command({action:'frame'}));
    await workspace.close();
  });
}
