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

import { apiMessagePost } from '@/core/http/api-message';
import { metricTagEstimate, type TagProposal } from '../model/metric-tag-policy';

const path = '/api/metrics/catalog/tag-policy/';

export async function estimateTags(proposal: TagProposal, signal?: AbortSignal) {
  const result = metricTagEstimate.parse(await apiMessagePost(path + 'estimate', proposal, { signal: signal ?? null }));
  if (
    result.start !== proposal.start ||
    result.end !== proposal.end ||
    JSON.stringify(result.rows.map(row => row.metric)) !== JSON.stringify(proposal.names)
  ) {
    throw new Error('Metric tag estimate scope changed');
  }
  return result;
}

export function applyTags(proposal: TagProposal, receipt: string) {
  return apiMessagePost(path + 'apply', { ...proposal, receipt });
}
