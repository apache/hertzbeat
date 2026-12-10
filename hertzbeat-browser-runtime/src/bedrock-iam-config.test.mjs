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
import { validateBedrockIamConfig, bedrockIamOptions } from './bedrock-iam-config.mjs';

const limits={maxOutputTokens:1024,maxImages:1,maxImageBytes:4194304,maxImagePixels:2097152,maxTextBytes:65536};
const config = Object.freeze({ protocol: 'bedrock-chat-completions-sigv4', auth: 'ec2-instance-role',
  region: 'us-east-1', baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',
  model: 'us.openai.gpt-6.1-sol' });
const policy = Object.freeze({ ...limits, enabled: true, maxRequests: 3, owner: 'test-owner', workspace: 'test-workspace', ...config });
const actor = Object.freeze({ owner: policy.owner, workspace: policy.workspace });

test('explicit trusted deployment binding returns only frozen nonsecret metadata', () => {
  const result = validateBedrockIamConfig(config, policy, actor);
  assert.deepEqual(result, { ...config, maxRequests: 3, ...limits, service: 'bedrock', endpoint: `${config.baseUrl}/chat/completions` });
  assert.equal(Object.isFrozen(result), true);
});

test('disabled, missing and cross-owner role grants fail closed', () => {
  for (const p of [undefined, {}, { ...policy, enabled: false }, { ...policy, owner: 'other' },
    { ...policy, workspace: 'other' }]) assert.throws(() => validateBedrockIamConfig(config, p, actor), /bedrock_iam_not_authorized/);
});

test('endpoint region model and explicit authentication cannot be inferred or overridden', () => {
  for (const patch of [{ protocol: 'chat-completions' }, { auth: 'default-chain' }, { region: 'us-west-2' },
    { model: 'other' }, { apiKey: 'synthetic' }, { baseUrl: config.baseUrl + '/' },
    { baseUrl: config.baseUrl + '?q=x' }, { baseUrl: 'https://localhost/openai/v1' },
    { baseUrl: 'https://user@bedrock-runtime.us-east-1.amazonaws.com/openai/v1' }]) {
    assert.throws(() => validateBedrockIamConfig({ ...config, ...patch }, policy, actor), /bedrock_iam_configuration_invalid/);
  }
});

test('even matching policy cannot authorize arbitrary hosts or unsupported partition syntax', () => {
  for (const patch of [{ region: '../host' }, { baseUrl: 'http://bedrock-runtime.us-east-1.amazonaws.com/openai/v1' },
    { baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com:443/openai/v1' }, { model: '' }]) {
    const c = { ...config, ...patch };
    assert.throws(() => validateBedrockIamConfig(c, { ...policy, ...c }, actor), /bedrock_iam_configuration_invalid/);
  }
});

test('inherited configuration fields cannot replace required own keys', () => {
  const inherited = Object.assign(Object.create({ model: config.model }), config);
  delete inherited.model;
  inherited.unexpected = true;
  assert.throws(() => validateBedrockIamConfig(inherited, policy, actor), /bedrock_iam_configuration_invalid/);
});


test('worker binding requires installation policy and exact authenticated actor separately', () => {
  const env={HERTZBEAT_BEDROCK_IAM_POLICY:JSON.stringify(policy),HERTZBEAT_MODEL_OWNER:actor.owner,
    HERTZBEAT_MODEL_WORKSPACE:actor.workspace,MIDSCENE_MODEL_NAME:config.model,
    MIDSCENE_MODEL_PROTOCOL:config.protocol,MIDSCENE_MODEL_BASE_URL:config.baseUrl};
  assert.equal(bedrockIamOptions(env,2000).deadline,2000);
  for(const key of ['HERTZBEAT_BEDROCK_IAM_POLICY','HERTZBEAT_MODEL_OWNER','HERTZBEAT_MODEL_WORKSPACE']) {
    assert.throws(()=>bedrockIamOptions({...env,[key]:undefined},2000),/bedrock_iam_not_authorized/);
  }
});
test('request cap is installation-owned, bounded positive integer, never a profile field',()=>{
 for(const maxRequests of [undefined,0,-1,9,1.5,'3'])assert.throws(()=>validateBedrockIamConfig(config,{...policy,maxRequests},actor),/bedrock_iam_configuration_invalid/);
 assert.throws(()=>validateBedrockIamConfig({...config,maxRequests:8},policy,actor),/bedrock_iam_configuration_invalid/);
});
