/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { archivePolicySchema, type ArchiveRule } from '../model/log-archive-policy';
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';

const endpoint = '/api/logs/archives';

function readPolicy(raw: unknown, workspace: string) {
  const value = archivePolicySchema.parse(raw);
  if (value.workspace !== workspace) throw new Error('Unexpected log archive workspace');
  return value;
}

export async function loadArchivePolicy(workspace: string, signal: AbortSignal) {
  return readPolicy(await apiMessageGet(endpoint, { signal }), workspace);
}

export async function replaceArchiveRules(workspace: string, baseRevision: number, rules: ArchiveRule[]) {
  const value = readPolicy(
    await apiMessagePut(endpoint, { revision: baseRevision, rules }, { preserveErrorEnvelope: true }),
    workspace
  );
  if (
    value.policy.revision !== baseRevision + 1 ||
    value.policy.rules.length !== rules.length ||
    value.policy.rules.some((item, index) => item.name !== rules[index]?.name || item.query !== rules[index]?.query)
  )
    throw new Error('Archive rules response did not match the submitted change');
  return value;
}
