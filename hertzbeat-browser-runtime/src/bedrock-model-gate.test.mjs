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
import { installModelTransport } from './target-scope.mjs';
const limits={maxOutputTokens:1024,maxImages:1,maxImageBytes:4194304,maxImagePixels:2097152,maxTextBytes:65536};
const protocol='bedrock-chat-completions-sigv4';
const deployment={...limits,enabled:true,maxRequests:3,owner:'owner',workspace:'workspace',protocol,auth:'ec2-instance-role',region:'us-east-1',baseUrl:'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',model:'us.openai.gpt-6.1-sol'};
const actor={owner:'owner',workspace:'workspace'};
const iam=()=>({deployment,actor,model:deployment.model,deadline:Date.now()+1000});
const init={method:'POST',body:JSON.stringify({model:deployment.model,messages:[{role:'user',content:'synthetic'}]})};
test('missing installation/actor binding fails before installing transport',()=>{
 assert.throws(()=>installModelTransport(deployment.baseUrl,()=>{},protocol),/bedrock_iam_not_authorized/);
});
test('privacy gate precedes credentials and failure remains sticky',async()=>{
 let creds=0;const restore=installModelTransport(deployment.baseUrl,async()=>{throw new Error('credential_release_denied');},protocol,{...iam(),credentials:()=>{creds++;assert.fail();}});
 try{await assert.rejects(fetch(deployment.baseUrl+'/chat/completions',init),/credential_release_denied/);assert.throws(()=>restore.assertHealthy(),/credential_release_denied/);assert.equal(creds,0);}finally{restore();}
});
test('global fetch does not permit metadata even when IAM is enabled',async()=>{
 const restore=installModelTransport(deployment.baseUrl,()=>{},protocol,iam());
 try{await assert.rejects(fetch('http://169.254.169.254/latest/api/token'),/model_destination_not_configured/);}finally{restore();}
});
test('IAM failure cannot be swallowed as a business assertion failure',async()=>{
 const restore=installModelTransport(deployment.baseUrl,()=>{},protocol,{...iam(),credentials:async()=>{throw new Error('private-provider-message');}});
 try{await assert.rejects(fetch(deployment.baseUrl+'/chat/completions',init),/^Error: bedrock_inference_failed$/);assert.throws(()=>restore.assertHealthy(),/bedrock_inference_failed/);}finally{restore();}
});
test('swallowed IAM destination mismatch still prevents reporting a business outcome',async()=>{
 const restore=installModelTransport(deployment.baseUrl,()=>{},protocol,iam());
 try{try{await fetch('https://wrong.invalid/');}catch{}assert.throws(()=>restore.assertHealthy(),/model_destination_not_configured/);}finally{restore();}
});
test('installed Midscene OpenAI client uses IAM transport with public noncredential sentinel',async()=>{
 const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url);
 const coreRequire=createRequire(require.resolve('@midscene/core',{paths:[require.resolve('@midscene/web')]}));
 const {default:OpenAI}=await import(coreRequire.resolve('openai'));
 const original=globalThis.fetch;let sent;
 globalThis.fetch=async(url,opts)=>{sent=opts;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"pass":false}'}}]}));};
 const restore=installModelTransport(deployment.baseUrl,()=>{},protocol,{...iam(),credentials:async()=>({accessKeyId:'AKIDEXAMPLE',secretAccessKey:'synthetic-secret-only',sessionToken:'synthetic-session'})});
 try {
  const client=new OpenAI({baseURL:deployment.baseUrl,apiKey:'bedrock-iam-no-bearer',maxRetries:0});
  const answer=await client.chat.completions.create({model:deployment.model,messages:[{role:'user',content:'synthetic'}],stream:false});
  assert.equal(answer.choices[0].message.content,'{"pass":false}');assert.match(sent.headers.authorization,/AWS4-HMAC-SHA256/);
  assert.equal(JSON.stringify(sent.headers).includes('bedrock-iam-no-bearer'),false);restore.assertHealthy();
 } finally {restore();globalThis.fetch=original;}
});
test('trusted request cap includes repeated SDK fetch attempts and stays sticky',async()=>{
 const original=globalThis.fetch;let sent=0,credentials=0,gates=0;
 globalThis.fetch=async()=>{sent++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'false'}}]}));};
 const restore=installModelTransport(deployment.baseUrl,()=>{gates++;},protocol,{...iam(),credentials:async()=>{credentials++;return {accessKeyId:'AKIDEXAMPLE',secretAccessKey:'synthetic-secret-only'};}});
 try {
  for(let i=0;i<3;i++)await fetch(deployment.baseUrl+'/chat/completions',init);
  await assert.rejects(fetch(deployment.baseUrl+'/chat/completions',init),/bedrock_request_limit/);
  assert.throws(()=>restore.assertHealthy(),/bedrock_request_limit/);
  assert.equal(sent,3);assert.equal(credentials,3);assert.equal(gates,3);
 }finally{restore();globalThis.fetch=original;}
});
test('one flow shares request consumption across transport installations',async()=>{
 const requestBudget={used:3,maxRequests:3};
 const restore=installModelTransport(deployment.baseUrl,()=>assert.fail('gate'),protocol,{...iam(),requestBudget});
 try {await assert.rejects(fetch(deployment.baseUrl+'/chat/completions',init),/bedrock_request_limit/);}finally{restore();}
});

test('installed Midscene gpt-5 builder preserves image detail with bounded signed request',async()=>{
 const {createRequire}=await import('node:module');
 const {dirname,join}=await import('node:path');
 const require=createRequire(import.meta.url);
 const core=dirname(require.resolve('@midscene/core',{paths:[require.resolve('@midscene/web')]}));
 const {callAI}=require(join(core,'ai-model/service-caller/index.js'));
 const {getModelRuntime}=require(join(core,'ai-model/models/registry.js'));
 const {default:sharp}=await import('sharp');
 const png=await sharp({create:{width:2,height:2,channels:3,background:'#ffffff'}}).png().toBuffer();
 const original=globalThis.fetch;let sent;
 globalThis.fetch=async(url,opts)=>{sent=JSON.parse(opts.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"pass":false}'}}]}));};
 const restore=installModelTransport(deployment.baseUrl,()=>{},protocol,{...iam(),deadline:Date.now()+5000,credentials:async()=>({accessKeyId:'AKIDEXAMPLE',secretAccessKey:'synthetic-secret-only',sessionToken:'synthetic-session'})});
 try {
  const runtime=getModelRuntime({modelName:deployment.model,modelFamily:'gpt-5',openaiBaseURL:deployment.baseUrl,openaiApiKey:'bedrock-iam-no-bearer',intent:'default',retryCount:0,timeout:3000});
  const result=await callAI([{role:'user',content:[{type:'text',text:'synthetic image assertion'},{type:'image_url',image_url:{url:'data:image/png;base64,'+png.toString('base64')}}]}],runtime);
  assert.equal(result.content,'{"pass":false}');
  assert.equal(sent.messages[0].content[1].image_url.detail,'original');
  assert.equal(sent.max_completion_tokens,1024);assert.equal(sent.max_tokens,undefined);
  assert.equal(sent.n,1);assert.equal(sent.stream,false);assert.equal(sent.reasoning_effort,'none');
  restore.assertHealthy();
 }finally{restore();globalThis.fetch=original;}
});
