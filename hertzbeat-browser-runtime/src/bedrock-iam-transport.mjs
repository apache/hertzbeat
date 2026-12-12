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
import { budgetBedrockBody } from './bedrock-request-budget.mjs';
// Licensed to the Apache Software Foundation (ASF) under one or more contributor license agreements.
import { SignatureV4 } from '@smithy/signature-v4';
import { Hash } from '@smithy/hash-node';
import { instanceRoleCredentials } from './bedrock-imds.mjs';

const failure = () => new Error('bedrock_inference_failed');
/** Official signer only. Neither configuration nor caller headers choose the signing destination. */
export async function signBedrockRequest(config, body, credentials, signingDate) {
  const endpoint = new URL(config.endpoint);
  const signer = new SignatureV4({ credentials, region: config.region, service: 'bedrock', sha256: Hash.bind(null, 'sha256') });
  return signer.sign({ protocol: 'https:', hostname: endpoint.hostname, method: 'POST', path: endpoint.pathname,
    headers: { host: endpoint.hostname, 'content-type': 'application/json' }, body }, signingDate ? { signingDate } : undefined);
}

/** Called only after the installation/actor gate and the existing request privacy/budget gate. */
export async function bedrockIamFetch(input, init, fetchOriginal, config, {
  deadline, signal: ownerSignal, now = Date.now, credentials = instanceRoleCredentials, sign = signBedrockRequest,
} = {}) {
  const controller = new AbortController();
  const signals = [ownerSignal, init?.signal ?? (input instanceof Request ? input.signal : undefined)].filter(Boolean);
  const signal = signals.length ? AbortSignal.any(signals) : undefined;
  const abort = () => controller.abort();
  let timer;
  const check = () => { if (controller.signal.aborted || signal?.aborted || !Number.isSafeInteger(deadline) || now() >= deadline) throw failure(); };
  const race = async job => {
    check();let stop;
    const cancelled = new Promise((_,reject) => { stop=()=>reject(failure());controller.signal.addEventListener('abort',stop,{once:true}); });
    try { const result=await Promise.race([job(),cancelled]);check();return result; }
    finally { controller.signal.removeEventListener('abort',stop); }
  };
  try {
    check();signal?.addEventListener('abort',abort,{once:true});timer=setTimeout(abort,deadline-now());
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    // Only bounded JSON request bytes. No arbitrary caller headers are forwarded or signed.
    let body = init?.body;
    if(url!==config.endpoint || method.toUpperCase()!=='POST' || typeof body!=='string' || Buffer.byteLength(body)>32*1024*1024)throw failure();
    const value=JSON.parse(body);
    if(value.model!==config.model || value.stream===true)throw failure();
    body=await race(()=>budgetBedrockBody(body,config,check));
    const identity=await race(()=>credentials({signal:controller.signal,deadline,now}));
    const signed=await race(()=>sign(config,body,identity));
    // A signing implementation cannot redirect the transport.
    const endpoint=new URL(config.endpoint);
    if(signed.hostname!==endpoint.hostname || signed.path!==endpoint.pathname || signed.method!=='POST' || signed.protocol!=='https:' || signed.body!==body)throw failure();
    const response=await race(()=>fetchOriginal(config.endpoint,{method:'POST',body,headers:signed.headers,signal:controller.signal,redirect:'error'}));
    if(!response.ok) { void response.body?.cancel().catch(()=>{});throw failure(); }
    const reader=response.body?.getReader();const chunks=[];let size=0;
    if(reader)try { while(true){const part=await race(()=>reader.read());if(part.done)break;size+=part.value.length;if(size>8*1024*1024)throw failure();chunks.push(part.value);} }
    finally { void reader.cancel().catch(()=>{}); }
    const bytes = Buffer.concat(chunks);
    const answer = JSON.parse(bytes.toString('utf8'));
    if (answer.error || !Array.isArray(answer.choices) || answer.choices.length !== 1) throw failure();
    const choice = answer.choices[0], message = choice?.message;
    if (choice.finish_reason !== 'stop' || !message || message.role !== 'assistant' || message.refusal
      || typeof message.content !== 'string' || !message.content.trim() || message.tool_calls?.length) throw failure();
    check();
    return new Response(bytes,{status:response.status,headers:{'content-type':'application/json'}});
  } catch { throw failure(); }
  finally { clearTimeout(timer);signal?.removeEventListener('abort',abort);controller.abort(); }
}
