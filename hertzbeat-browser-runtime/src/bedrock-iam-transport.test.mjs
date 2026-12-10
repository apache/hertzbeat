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
import { signBedrockRequest,bedrockIamFetch } from './bedrock-iam-transport.mjs';
const config={maxOutputTokens:1024,maxImages:1,maxImageBytes:4194304,maxImagePixels:2097152,maxTextBytes:65536,region:'us-east-1',model:'us.openai.gpt-6.1-sol',endpoint:'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/chat/completions'};
const identity={accessKeyId:'AKIDEXAMPLE',secretAccessKey:'synthetic-secret-only',sessionToken:'synthetic-session'};
const body=JSON.stringify({model:config.model,messages:[{role:'user',content:'synthetic'}],stream:false});
const answer=JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"pass":false}'}}]});
const init={method:'POST',body,headers:{authorization:'Bearer must-not-leak',cookie:'must-not-leak'}};
test('actual official Smithy signer signs exact runtime path with temporary session header',async()=>{
 const signed=await signBedrockRequest(config,body,identity);
 assert.match(signed.headers.authorization,/AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/bedrock\/aws4_request/);
 assert.equal(signed.headers['x-amz-security-token'],identity.sessionToken);assert.equal(signed.body,body);
});
test('transport uses actual signer with fake credentials, strips bearer and has no redirects',async()=>{
 let seen;
 const response=await bedrockIamFetch(config.endpoint,init,async(url,options)=>{seen={url,options};return new Response(answer);},config,{deadline:Date.now()+1000,credentials:async()=>identity});
 assert.equal(await response.text(),answer);assert.equal(seen.options.redirect,'error');
 assert.match(seen.options.headers.authorization,/AWS4-HMAC-SHA256/);assert.equal(seen.options.headers.cookie,undefined);
});
test('wrong destination/model and streaming reject before credentials',async()=>{
 for(const [url,b] of [[config.endpoint+'/bad',body],[config.endpoint,JSON.stringify({model:'other'})],[config.endpoint,JSON.stringify({model:config.model,stream:true})]]){
 await assert.rejects(bedrockIamFetch(url,{...init,body:b},()=>assert.fail('fetch'),config,{deadline:Date.now()+1000,credentials:()=>assert.fail('credentials')}),/bedrock_inference_failed/);
 }
});
test('cancellation during credential resolution cannot cause late signing or fetch',async()=>{
 const c=new AbortController();let release;
 const p=bedrockIamFetch(config.endpoint,{...init,signal:c.signal},()=>assert.fail('fetch'),config,{deadline:Date.now()+1000,credentials:()=>new Promise(r=>release=r),sign:()=>assert.fail('sign')});
 while(!release)await Promise.resolve();c.abort();await assert.rejects(p,/bedrock_inference_failed/);release(identity);await Promise.resolve();
});
test('AWS failures expose no provider body',async()=>{
 await assert.rejects(bedrockIamFetch(config.endpoint,init,async()=>new Response('secret',{status:403}),config,{deadline:Date.now()+1000,credentials:async()=>identity}),/^Error: bedrock_inference_failed$/);
});
test('absolute deadline is rechecked after credentials before signer',async()=>{
 let time=1000;
 await assert.rejects(bedrockIamFetch(config.endpoint,init,()=>assert.fail('fetch'),config,{
 deadline:2000,now:()=>time,credentials:async()=>{time=2000;return identity;},sign:()=>assert.fail('sign')}),/bedrock_inference_failed/);
});
test('installation-run cancellation aborts even when SDK has its own signal',async()=>{
 const owner=new AbortController(),sdk=new AbortController();let release;
 const p=bedrockIamFetch(config.endpoint,{...init,signal:sdk.signal},()=>assert.fail('fetch'),config,{
 deadline:Date.now()+1000,signal:owner.signal,credentials:async()=>identity,sign:()=>new Promise(r=>release=r)});
 while(!release)await Promise.resolve();owner.abort();await assert.rejects(p,/bedrock_inference_failed/);release({});
});
test('HTTP200 provider refusals/incomplete/invalid responses are transport errors, not false assertions',async()=>{
 for(const response of ['not json','{}','{"choices":[]}',JSON.stringify({choices:[{finish_reason:'length',message:{role:'assistant',content:'partial'}}]}),JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',refusal:'cannot',content:'no'}}]})]) {
 await assert.rejects(bedrockIamFetch(config.endpoint,init,async()=>new Response(response),config,{deadline:Date.now()+1000,credentials:async()=>identity}),/bedrock_inference_failed/);
 }
});
test('official signer deterministic fixture binds date, body hash, region, service and path',async()=>{
 const signed=await signBedrockRequest(config,'{"model":"synthetic"}',identity,new Date('2026-01-01T00:00:00Z'));
 assert.equal(signed.headers['x-amz-date'],'20260101T000000Z');
 assert.equal(signed.headers['x-amz-content-sha256'],'ca4a573c7438d3c7f5b3f723e63b553c79965c55d0cec655eacbacff58044d41');
 assert.equal(signed.headers.authorization,'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260101/us-east-1/bedrock/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature=669f55ed84527f9ae07b15edc59349b2d88b9419de8154d016dcf5f6861a76b8');
 const changed=await signBedrockRequest(config,'{"model":"different"}',identity,new Date('2026-01-01T00:00:00Z'));
 assert.notEqual(changed.headers.authorization,signed.headers.authorization);
});
test('completion deadline crossing after final read is rejected before returning response',async()=>{
 let finished=false,afterReadChecks=0,index=0;
 const response={ok:true,status:200,body:{getReader:()=>({read:async()=>{
   if(index++===0)return {done:false,value:Buffer.from(answer)};
   finished=true;return {done:true};
 },cancel:async()=>{}})}};
 await assert.rejects(bedrockIamFetch(config.endpoint,init,async()=>response,config,{
  deadline:2000,now:()=>finished && ++afterReadChecks>1?2000:1000,credentials:async()=>identity,
 }),/bedrock_inference_failed/);
 assert.equal(afterReadChecks,2);
});
test('budget rejection happens before any credential resolution or signed request',async()=>{
 await assert.rejects(bedrockIamFetch(config.endpoint,{...init,body:JSON.stringify({model:config.model,messages:[{role:'user',content:[{type:'image_url',image_url:{url:'https://example.org/image'}}]}]})},()=>assert.fail('fetch'),config,{
 deadline:Date.now()+1000,credentials:()=>assert.fail('credentials'),sign:()=>assert.fail('sign')}),/bedrock_inference_failed/);
});
