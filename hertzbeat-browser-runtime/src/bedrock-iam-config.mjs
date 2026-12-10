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
import { validateRequestBudget } from './bedrock-request-budget.mjs';
/** Pure configuration validation only. This module never resolves credentials or sends requests.
 * deployment must come from trusted installation policy, never a model request/profile itself.
 */
export function validateBedrockIamConfig(config, deployment, actor) {
  const authorized = deployment?.enabled === true
    && typeof deployment.owner === 'string' && deployment.owner.length > 0
    && typeof deployment.workspace === 'string' && deployment.workspace.length > 0
    && actor?.owner === deployment.owner && actor?.workspace === deployment.workspace;
  if (!authorized) throw new Error('bedrock_iam_not_authorized');
  if (!Number.isSafeInteger(deployment.maxRequests) || deployment.maxRequests < 1 || deployment.maxRequests > 8)
    throw new Error('bedrock_iam_configuration_invalid');
  const budgets = validateRequestBudget(deployment);
  const fields = ['protocol', 'auth', 'region', 'baseUrl', 'model'];
  if (!config || Object.keys(config).length !== fields.length
    || fields.some(key => !Object.hasOwn(config, key) || typeof config[key] !== 'string' || config[key] !== deployment[key])
    || config.protocol !== 'bedrock-chat-completions-sigv4' || config.auth !== 'ec2-instance-role'
    || !/^[a-z]{2}-[a-z]+-\d$/.test(config.region)
    || config.baseUrl !== `https://bedrock-runtime.${config.region}.amazonaws.com/openai/v1`
    || !/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,255}$/.test(config.model)) {
    throw new Error('bedrock_iam_configuration_invalid');
  }
  return Object.freeze({ ...Object.fromEntries(fields.map(key => [key, config[key]])), maxRequests: deployment.maxRequests, ...budgets, service: 'bedrock', endpoint: `${config.baseUrl}/chat/completions` });
}

/** Process installation policy is distinct from per-command model/actor metadata. */
export function bedrockIamOptions(environment, deadline, signal) {
  let deployment;
  try {
    const raw = environment.HERTZBEAT_BEDROCK_IAM_POLICY;
    if (typeof raw !== 'string' || raw.length > 4096) throw new Error();
    deployment = JSON.parse(raw);
  } catch { throw new Error('bedrock_iam_not_authorized'); }
  const actor = { owner: environment.HERTZBEAT_MODEL_OWNER, workspace: environment.HERTZBEAT_MODEL_WORKSPACE };
  const model = environment.MIDSCENE_MODEL_NAME;
  validateBedrockIamConfig({ protocol: environment.MIDSCENE_MODEL_PROTOCOL, auth: deployment?.auth,
    region: deployment?.region, baseUrl: environment.MIDSCENE_MODEL_BASE_URL, model }, deployment, actor);
  return { deployment, actor, model, deadline, signal };
}
