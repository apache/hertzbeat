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

export const metricRankSchema = z
  .object({
    limit: z.union([
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(25),
      z.literal(50),
      z.literal(100)
    ]),
    by: z.enum(['max', 'mean', 'min', 'sum', 'last', 'l2norm', 'area']),
    direction: z.enum(['asc', 'desc'])
  })
  .strict()
  .refine(rank => rank.by !== 'sum' || (rank.limit !== 15 && rank.limit !== 20));
export type MetricRank = z.infer<typeof metricRankSchema>;

const general =
  /^top\s*\(\s*([a-z])\s*,\s*(5|10|25|50|100)\s*,\s*(['"])(max|mean|min|sum|last|l2norm|area)\3\s*,\s*(['"])(asc|desc)\5\s*\)$/u;
const short = /^(top|bottom)(5|10|15|20)_(mean|min|max|last|area|l2norm)2?\s*\(\s*([a-z])\s*\)$/u;

export function parseMetricRank(expression: string) {
  const input = expression.trim();
  const call = general.exec(input);
  if (call)
    return {
      source: call[1]!,
      rank: metricRankSchema.parse({ limit: Number(call[2]), by: call[4], direction: call[6] })
    };
  const alias = short.exec(input);
  if (alias)
    return {
      source: alias[4]!,
      rank: metricRankSchema.parse({
        limit: Number(alias[2]),
        by: alias[3],
        direction: alias[1] === 'top' ? 'desc' : 'asc'
      })
    };
  return undefined;
}

export function rankedTimeControl(rank: MetricRank | undefined, temporal?: string) {
  return rank ? 'rank_v1:' + [rank.limit, rank.by, rank.direction, temporal ?? 'raw'].join(':') : temporal;
}

/** Every ranked frame must be a populated winner, including when the complete selection is empty. */
export function completeRankFrames(
  stats: { totalSeries: number; nonEmptySeries: number } | null,
  frames: { data: unknown[][] | null }[] | null | undefined
) {
  return (
    !!frames &&
    stats?.totalSeries === frames.length &&
    stats.nonEmptySeries === frames.length &&
    frames.every(frame => !!frame.data?.length)
  );
}
