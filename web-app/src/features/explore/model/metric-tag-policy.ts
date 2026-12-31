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

import { z } from 'zod';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { InventoryItem } from './metric-inventory-columns';

const tags = z.array(z.string()).max(128);
const policy = z.object({ mode: z.enum(['all', 'include', 'exclude']), tags });
const count = z.number().int().nonnegative().nullable();
const measurement = z
  .object({
    state: z.enum(['ready', 'empty', 'ineligible', 'scope_too_large', 'unavailable']),
    samples: count,
    reported: count,
    current: count,
    proposed: count,
    reportedTags: tags
  })
  .refine(({ state, samples, reported, current, proposed, reportedTags }) => {
    if (state === 'empty') return [samples, reported, current, proposed].every(n => n === 0) && !reportedTags.length;
    if (state !== 'ready') return [samples, reported, current, proposed].every(n => n === null) && !reportedTags.length;
    return (
      samples !== null &&
      reported !== null &&
      current !== null &&
      proposed !== null &&
      samples >= reported &&
      reported >= Math.max(current, proposed) &&
      Math.min(current, proposed) > 0
    );
  });
export const metricTagEstimate = z.object({
  start: z.number(),
  end: z.number(),
  applicable: z.boolean(),
  receipt: z.string().regex(/^[a-f0-9]{64}$/),
  rows: z
    .array(
      z.object({
        metric: z.string(),
        revision: z.number().int().nonnegative(),
        policy,
        previous: policy.nullable(),
        proposed: policy,
        measured: measurement,
        editableTags: tags
      })
    )
    .min(1)
    .max(10)
});

export type TagEstimate = z.infer<typeof metricTagEstimate>;
export type TagPolicy = z.infer<typeof policy>;
export type TagProposal = { names: string[]; start: number; end: number; policy: TagPolicy | null; restore: boolean };
export function tagProposal(names: string[], window: ExactTimeWindow, selected: TagPolicy | null): TagProposal {
  return { names: [...names].sort(), start: window.from, end: window.to, policy: selected, restore: selected === null };
}

export function eligible(item: InventoryItem) {
  const metadata = item.metadata;
  return (
    metadata?.source === 'opentelemetry' &&
    metadata.quality === 'declared' &&
    ['gauge', 'counter', 'updowncounter', 'updown_counter'].includes(metadata.declaredType ?? '') &&
    !item.metricName.includes('__') &&
    item.metricName.length <= 255
  );
}
