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
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
test('subscription worker loads and fake model succeeds with optional IAM dependency loading blocked',async()=>{
 const script=`
 import {registerHooks} from 'node:module';
 import assert from 'node:assert/strict';
 let blocked=0;
 registerHooks({resolve(specifier,context,next){
  if(specifier.startsWith('@smithy/') || specifier==='sharp' || specifier.includes('bedrock-iam-transport')){
   blocked++;throw new Error('OPTIONAL_PROVIDER_MUST_NOT_LOAD');
  }
  return next(specifier,context);
 }});
 await import(${JSON.stringify(new URL('./worker.mjs',import.meta.url).href)});
 const {installModelTransport}=await import(${JSON.stringify(new URL('./target-scope.mjs',import.meta.url).href)});
 let sent=0;
 globalThis.fetch=async(url)=>{
  sent++;assert.equal(String(url),'https://api.openai.com/v1/responses');
  const response={id:'synthetic',status:'completed',model:'synthetic',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'true'}]}]};
  return new Response('event: response.completed\\ndata: '+JSON.stringify({type:'response.completed',response})+'\\n\\n',{headers:{'content-type':'text/event-stream'}});
 };
 const restore=installModelTransport('https://api.openai.com/v1',()=>{},'chatgpt-responses');
 try{
  const result=await fetch('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{authorization:'Bearer synthetic'},body:JSON.stringify({model:'synthetic',messages:[{role:'user',content:'synthetic public assertion'}]})});
  const body=await result.json();assert.equal(body.choices[0].message.content,'true');restore.assertHealthy();assert.equal(sent,1);assert.equal(blocked,0);
 }finally{restore();}
 process.stdout.write('SUBSCRIPTION_LOAD_ISOLATED');`;
 const {stdout}=await run(process.execPath,['--input-type=module','-e',script],{timeout:10000,env:{PATH:process.env.PATH}});
 assert.match(stdout,/SUBSCRIPTION_LOAD_ISOLATED/);
});
