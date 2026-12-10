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
import { EventEmitter } from 'node:events';
import { replaySemanticStep as replayCandidateDrag, inspectDragPoint as inspectPoint, supportsRecordedReplay } from './semantic-replay.mjs';
const origin='https://ordinary.test';
function fixture(){
 const p=new EventEmitter(), frame={}; let closed=false; const calls=[];
 const handle={ownerFrame:async()=>frame,evaluate:async fn=>fn.name==='describeSemanticElement'?{kind:'tap'}:true,
 scrollIntoViewIfNeeded:async()=>{},boundingBox:async()=>({x:10,y:10,width:20,height:20})};
 Object.assign(p,{url:()=>origin,mainFrame:()=>frame,isClosed:()=>closed,close:async()=>{closed=true;calls.push('close');},evaluate:async()=>true,
 getByTestId:()=>({waitFor:async()=>{},elementHandle:async()=>handle}),mouse:{move:async()=>calls.push('move'),down:async()=>calls.push('down'),up:async()=>calls.push('up')}});
 const raw={type:'drag',target:'item',locator:{kind:'testId',name:'item'},sourceOrigin:origin,dx:40,dy:10};
 return {p,frame,handle,calls,raw,run:(options={})=>replayCandidateDrag(p,raw,origin,10000,{replayProfile:'authorized-site-v1',...options})};
}
test('ordinary main-frame coordinate sequence, no retry',async()=>{const f=fixture();await f.run();assert.deepEqual(f.calls,['move','down',...Array(8).fill('move'),'up']);assert.equal(f.p.listenerCount('framenavigated'),0);});
for(const op of ['move','down','up'])test(`${op} rejection closes owned page and suppresses evidence`,async()=>{const f=fixture();f.p.mouse[op]=async()=>{f.calls.push(op);throw Error('failed');};await assert.rejects(f.run(),e=>e.skipEvidence&&e.code==='SEMANTIC_ACTION_UNCERTAIN');assert.equal(f.calls.filter(x=>x===op).length,1);assert.equal(f.calls.at(-1),'close');});
test('hover navigation fails before down',async()=>{const f=fixture();f.p.mouse.move=async()=>{f.calls.push('move');f.p.emit('framenavigated',f.frame);};await assert.rejects(f.run(),e=>e.skipEvidence);assert.deepEqual(f.calls,['move','close']);});
test('sensitive endpoint denies without dispatch',async()=>{const f=fixture();f.p.evaluate=async()=>false;await assert.rejects(f.run(),/unsupported/);assert.deepEqual(f.calls,[]);});
test('source frame cannot be foreign/same-origin subframe',async()=>{const f=fixture();f.handle.ownerFrame=async()=>({});await assert.rejects(f.run(),/unsupported/);assert.deepEqual(f.calls,[]);});
test('tagged drag requires authorized profile and initial main frame',async()=>{const f=fixture();await assert.rejects(f.run({replayProfile:undefined}),/unsupported/);assert.deepEqual(f.calls,[]);for(const extra of [{sourceOrigin:'https://other.test'},{locator:{...f.raw.locator,frames:[{kind:'id',name:'frame'}]}},{type:'dragdrop'}])assert.equal(supportsRecordedReplay({...f.raw,...extra},origin,'authorized-site-v1'),false);assert.equal(supportsRecordedReplay({...f.raw,sourceOrigin:undefined},origin,undefined),true);});
test('release failure plus owner cleanup failure still suppresses evidence',async()=>{const f=fixture();f.p.mouse.up=async()=>{f.calls.push('up');throw Error();};f.p.close=async()=>{throw Error();};let abort=0;await assert.rejects(f.run({onAbortFailure:async()=>{abort++;throw Error();}}),e=>e.skipEvidence);assert.equal(abort,1);assert.equal(f.calls.filter(x=>x==='up').length,1);});
test('deadline invalidates a late move continuation deterministically', {timeout:3000}, async t=>{
 t.mock.timers.enable({apis:['setTimeout']});t.mock.method(performance,'now',()=>0);
 const f=fixture();let release,ready;const entered=new Promise(r=>ready=r);f.p.mouse.move=()=>{f.calls.push('move');ready();return new Promise(r=>release=r);};
 const task=f.run();const rejected=assert.rejects(task,e=>e.skipEvidence);await entered;t.mock.timers.tick(10000);await rejected;release();await Promise.resolve();await Promise.resolve();assert.deepEqual(f.calls,['move','close']);
});
test('actual hit and sensitive ancestor are inspected, not normalized up',()=>{
 const old={window:globalThis.window,document:globalThis.document,innerWidth:globalThis.innerWidth,innerHeight:globalThis.innerHeight};
 try {const doc={};const win={origin,location:{origin}};win.top=win;Object.assign(globalThis,{window:win,document:doc,innerWidth:100,innerHeight:100});
 const safe={getRootNode:()=>doc,matches:()=>false,parentElement:null};doc.elementFromPoint=()=>safe;
 assert.equal(inspectPoint({x:20,y:20,origin}),true);
 safe.parentElement={matches:s=>s.includes('input'),parentElement:null};assert.equal(inspectPoint({x:20,y:20,origin}),false);
 assert.equal(inspectPoint({x:100,y:20,origin}),false);
 }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete globalThis[k];else globalThis[k]=v;}}
});

test('second move rejection never releases or retries',async()=>{const f=fixture();let n=0;f.p.mouse.move=async()=>{f.calls.push('move');if(++n===2)throw Error();};await assert.rejects(f.run(),e=>e.skipEvidence);assert.deepEqual(f.calls,['move','down','move','close']);});
test('navigation during intermediate movement stops subsequent dispatch',async()=>{const f=fixture();let n=0;f.p.mouse.move=async()=>{f.calls.push('move');if(++n===3)f.p.emit('framenavigated',f.frame);};await assert.rejects(f.run(),e=>e.skipEvidence);assert.deepEqual(f.calls,['move','down','move','move','close']);});
test('navigation after release closes without second release',async()=>{const f=fixture();f.p.mouse.up=async()=>{f.calls.push('up');f.p.emit('framenavigated',f.frame);};await assert.rejects(f.run(),e=>e.skipEvidence);assert.equal(f.calls.filter(x=>x==='up').length,1);assert.equal(f.calls.at(-1),'close');});
test('descriptor becoming sensitive after hover prevents down',async()=>{const f=fixture();let sensitive=false;f.p.mouse.move=async()=>{f.calls.push('move');sensitive=true;};f.handle.evaluate=async fn=>fn.name==='describeSemanticElement'?(sensitive?{error:'WORKSPACE_RECORDING_LOGIN_REQUIRED'}:{kind:'tap'}):true;await assert.rejects(f.run(),e=>e.skipEvidence);assert.deepEqual(f.calls,['move','close']);});
test('failed close without owner callback remains uncertain, not cleaned',async()=>{const f=fixture();f.p.mouse.move=async()=>{throw Error();};f.p.close=async()=>{throw Error();};await assert.rejects(f.run(),e=>e.skipEvidence&&e.code==='SEMANTIC_ACTION_UNCERTAIN');assert.equal(f.p.isClosed(),false);});
test('late pre-dispatch evaluate after deadline cannot move',{timeout:3000},async t=>{
 t.mock.timers.enable({apis:['setTimeout']});t.mock.method(performance,'now',()=>0);const f=fixture();let release,ready;const entered=new Promise(r=>ready=r);
 f.handle.evaluate=()=>{ready();return new Promise(r=>release=r);};const task=f.run();const rejected=assert.rejects(task,e=>e.skipEvidence);await entered;t.mock.timers.tick(10000);await rejected;release(true);await Promise.resolve();await Promise.resolve();assert.deepEqual(f.calls,['close']);
});
test('unsettled close uses 250ms grace and delegates cleanup once',{timeout:3000},async t=>{
 t.mock.timers.enable({apis:['setTimeout']});t.mock.method(performance,'now',()=>0);const f=fixture();let ready;const entered=new Promise(r=>ready=r);f.p.mouse.move=async()=>{throw Error();};f.p.close=()=>{ready();return new Promise(()=>{});};let abort=0;
 const task=f.run({onAbortFailure:async()=>{abort++;}});const rejected=assert.rejects(task,e=>e.skipEvidence);await entered;t.mock.timers.tick(249);await Promise.resolve();assert.equal(abort,0);t.mock.timers.tick(1);await rejected;assert.equal(abort,1);assert.equal(f.p.isClosed(),false);
});

test('sensitive planned intermediate point stops before next move',async()=>{const f=fixture();f.p.evaluate=async(_fn,p)=>p.x!==25;await assert.rejects(f.run(),e=>e.skipEvidence);assert.deepEqual(f.calls,['move','down','close']);});

test('never-settling abort owner cannot hold uncertain result beyond cleanup grace',{timeout:3000},async t=>{
 t.mock.timers.enable({apis:['setTimeout']});t.mock.method(performance,'now',()=>0);
 const f=fixture();f.p.mouse.move=async()=>{throw Error();};f.p.close=async()=>{throw Error();};
 let entered;const ready=new Promise(r=>entered=r);let calls=0;
 const task=f.run({onAbortFailure:()=>{calls++;entered();return new Promise(()=>{});}});
 const rejected=assert.rejects(task,e=>e.skipEvidence&&e.code==='SEMANTIC_ACTION_UNCERTAIN');
 await ready;t.mock.timers.tick(250);await rejected;assert.equal(calls,1);assert.equal(f.p.isClosed(),false);
});
test('stalled close consumes total grace; stalled delegate adds no second grace',{timeout:3000},async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let now=0;t.mock.method(performance,'now',()=>now);
 const f=fixture();let entered;const ready=new Promise(r=>entered=r);f.p.mouse.move=async()=>{throw Error();};
 f.p.close=()=>{entered();return new Promise(()=>{});};let delegated=0;
 const rejected=assert.rejects(f.run({onAbortFailure:()=>{delegated++;return new Promise(()=>{});}}),e=>e.skipEvidence);
 await ready;now=250;t.mock.timers.tick(250);await rejected;
 assert.equal(delegated,1);assert.equal(f.p.isClosed(),false);
});
