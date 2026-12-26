/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { apiMessageGet, apiMessagePostWithErrorEnvelope, apiMessagePut } from '@/core/http/api-message';
import {
  overrideAssetsSchema,
  overridePageSchema,
  policySchema,
  type IntegrationName,
  previewSchema,
  type NormalizationPolicy,
  type NormalizationScope
} from '../model/otlp-normalization';

const policyPath = '/api/ingestion/otlp/normalization';

export async function loadNormalizationPolicy(signal: AbortSignal) {
  return policySchema.parse(await apiMessageGet(policyPath, { signal }));
}

export async function saveNormalizationPolicy(policy: NormalizationPolicy) {
  return policySchema.parse(await apiMessagePut(policyPath, policy, { preserveErrorEnvelope: true }));
}

export async function loadIntegrationNames(scope: string, page: number, signal: AbortSignal) {
  const params = new URLSearchParams(scope);
  params.set('page', String(page));
  return overridePageSchema.parse(
    await apiMessageGet(policyPath + '/integration-overrides?' + params.toString(), { signal })
  );
}

export async function loadIntegrationAssets(name: IntegrationName, signal: AbortSignal) {
  const params = new URLSearchParams({ baseService: name.baseService, overrideService: name.overrideService });
  return overrideAssetsSchema.parse(
    await apiMessageGet(policyPath + '/integration-overrides/assets?' + params.toString(), { signal })
  );
}

export async function previewNormalizationPolicy(scope: NormalizationScope, policy: NormalizationPolicy) {
  return previewSchema.parse(await apiMessagePostWithErrorEnvelope(policyPath + '/preview', { ...scope, policy }));
}
