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
import { instanceRoleCredentials, metadataRequest } from './bedrock-imds.mjs';
import { EventEmitter } from 'node:events';
const now = () => 1000;
const payload = { Code: 'Success', AccessKeyId: 'A'.repeat(20), SecretAccessKey: 'b'.repeat(40), Token: 'synthetic-session', Expiration: new Date(100000).toISOString() };
function fake(values) { const calls=[]; return { calls, transport: async req => { calls.push(req); return values.shift(); } }; }
test('IMDSv2 token, single role and temporary credentials use fixed paths only', async () => {
  const f=fake(['synthetic-token','role\n',JSON.stringify(payload)]);
  const result=await instanceRoleCredentials({ now, deadline: 5000, transport:f.transport });
  assert.equal(result.accessKeyId,payload.AccessKeyId);
  assert.deepEqual(f.calls.map(c=>[c.method,c.path]),[['PUT','/latest/api/token'],['GET','/latest/meta-data/iam/security-credentials/'],['GET','/latest/meta-data/iam/security-credentials/role']]);
  assert.equal(f.calls[1].headers['X-aws-ec2-metadata-token'],'synthetic-token');
});
test('token failure never falls back to IMDSv1 or ambient credentials', async () => {
  let calls=0;
  await assert.rejects(instanceRoleCredentials({now,deadline:5000,transport:async()=>{calls++;throw new Error('secret');}}),/^Error: bedrock_credentials_unavailable$/);
  assert.equal(calls,1);
});
test('multiple roles, unsafe token, malformed or expired credentials fail closed', async () => {
  for(const values of [['bad\nheader'],['token','role\nother'],['token','role','{}'],['token','role',JSON.stringify({...payload,Expiration:new Date(2000).toISOString()})]]) {
    const f=fake(values); await assert.rejects(instanceRoleCredentials({now,deadline:5000,transport:f.transport}),/bedrock_credentials_unavailable/);
  }
});
test('cancel aborts hung metadata and ignores late completion', async () => {
  const c=new AbortController();let release;let calls=0;
  const pending=instanceRoleCredentials({now,deadline:5000,signal:c.signal,transport:()=>{calls++;return new Promise(r=>release=r);}});
  c.abort();await assert.rejects(pending,/bedrock_credentials_unavailable/);release('token');await Promise.resolve();assert.equal(calls,1);
});
test('already expired budget never invokes metadata', async () => {
  await assert.rejects(instanceRoleCredentials({now,deadline:1000,transport:()=>assert.fail('network')}),/bedrock_credentials_unavailable/);
});
test('dedicated metadata HTTP fixes host and rejects redirects', async () => {
  let opts;
  const http=(options,callback)=>{opts=options;const req=new EventEmitter();req.end=()=>{const res=new EventEmitter();res.statusCode=302;res.destroy=()=>{};callback(res);};return req;};
  await assert.rejects(metadataRequest({method:'PUT',path:'/latest/api/token',headers:{},signal:undefined},http),/bedrock_credentials_unavailable/);
  assert.equal(opts.hostname,'169.254.169.254');assert.equal(opts.port,80);assert.equal(opts.agent,false);
});
