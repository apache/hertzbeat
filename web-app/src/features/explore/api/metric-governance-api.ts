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

import { apiMessageGet, apiMessagePost } from '@/core/http/api-message';
import { z } from 'zod';
import type { GovernanceDraft, GovernancePreview } from '../model/metric-governance';

const governanceSetting = z.enum(['enable', 'disable', 'inherit']);
const governancePreview = z.object({
  state: z.enum(['ready', 'empty', 'narrow_prefix']),
  matched: z.number().int().nonnegative(),
  applicable: z.boolean(),
  receipt: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .nullable(),
  rows: z
    .array(
      z.object({
        metric: z.string(),
        key: z.string().min(1),
        revision: z.number().int().nonnegative(),
        current: governanceSetting,
        previous: governanceSetting.nullable(),
        proposed: governanceSetting.nullable()
      })
    )
    .max(100)
});

const base = '/api/metrics/catalog/governance/';
export async function loadPercentileSetting(metric: string, source: string, signal: AbortSignal) {
  return governanceSetting.parse(
    await apiMessageGet(
      '/api/ingestion/otlp/metrics/percentiles?' + new URLSearchParams({ metric, source }).toString(),
      { signal }
    )
  );
}

export async function previewGovernance(draft: GovernanceDraft): Promise<GovernancePreview> {
  const preview = governancePreview.parse(await apiMessagePost(base + 'preview', draft));
  const rows = preview.rows;
  const applicable = rows.every(row => row.proposed !== null) && rows.some(row => row.current !== row.proposed);
  if (
    preview.applicable !== applicable ||
    (preview.state === 'ready') !== Boolean(rows.length) ||
    rows.length > preview.matched ||
    new Set(rows.map(row => row.key)).size !== rows.length ||
    (preview.state !== 'narrow_prefix') !== Boolean(preview.receipt) ||
    rows.some(
      row =>
        !row.metric.startsWith(draft.prefix) ||
        row.proposed !== (draft.setting === 'restore' ? row.previous : draft.setting)
    )
  ) {
    throw new Error('Invalid catalog configuration preview');
  }
  return preview;
}

export function applyGovernance({ draft, receipt }: { draft: GovernanceDraft; receipt: string }) {
  return apiMessagePost(base + 'apply', { ...draft, receipt });
}
