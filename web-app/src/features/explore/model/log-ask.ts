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

import { z } from 'zod';

import { EXPLORE_TIME_RANGES, timeRangeMilliseconds } from './explore-time-range';
import type { ExploreQueryPatch } from './explore-query-patch';

const proposal = { search: z.string().min(1).max(8192), matchedCount: z.number().int().positive() };
const window = z
  .object({
    preset: z.enum(EXPLORE_TIME_RANGES),
    start: z.number().int().positive(),
    end: z.number().int().positive()
  })
  .refine(value => value.end - value.start === timeRangeMilliseconds(value.preset));

export const logAskResponse = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), ...proposal, window: z.null().optional() }),
  z.object({ state: z.literal('ready_with_time'), ...proposal, window }),
  z.object({
    state: z.enum([
      'unsupported',
      'wider_window',
      'empty',
      'literal',
      'disabled',
      'storage_unavailable',
      'model_unavailable'
    ])
  })
]);

export type LogAskWindow = z.infer<typeof window>;
export type LogAskResult = z.infer<typeof logAskResponse>;
export type LogAskProposal = Extract<LogAskResult, { search: string }>;

export type LogAskTimePatch = Pick<ExploreQueryPatch, 'timeRange' | 'start' | 'end'>;

export function logAskWindowPatch(value: LogAskWindow, relativeEnd?: number): LogAskTimePatch {
  const timeRange = value.preset;
  if (relativeEnd === value.end) return { timeRange, start: undefined, end: undefined };
  return { timeRange, start: value.start, end: value.end };
}

export type LogAskContext = {
  scope: Record<string, string>;
  identity: string;
  literal: boolean;
  timeZone: string;
  pendingWindow?: LogAskWindow | undefined;
  request: (scope: Record<string, string>, question: string, signal: AbortSignal) => Promise<LogAskResult>;
  apply: (search: string, window?: LogAskWindow) => void;
};
