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
import type { ExactTimeWindow } from '@/shared/query-context';

const count = z.number().int().nonnegative().safe();
const timestamp = count.max(8_640_000_000_000_000);
const text = z.string().regex(/\S/);
const finding = z.object({
  kind: z.literal('CONTAINER_WAITING'),
  namespace: text,
  pod: text,
  uid: text,
  container: text,
  reason: text,
  samples: count.min(2),
  firstSeenAt: timestamp,
  seenAt: timestamp,
  query: text
});
const insights = z.object({
  start: timestamp,
  end: timestamp,
  status: z.enum(['NO_DATA', 'INSUFFICIENT_DATA', 'READY']),
  observedContainers: count,
  observations: count,
  totalFindings: count,
  findings: z.array(finding)
});

export type ServiceInfrastructureInsights = z.output<typeof insights>;

function consistentCoverage(data: ServiceInfrastructureInsights) {
  const { observedContainers, observations, totalFindings, findings } = data;
  if (findings.length > totalFindings || totalFindings > observedContainers) return false;
  if (data.status === 'NO_DATA') {
    return observations === 0 && observedContainers === 0;
  }
  if (observedContainers === 0) return false;
  if (totalFindings > 0 && findings.length === 0) return false;
  if (data.status === 'INSUFFICIENT_DATA' && totalFindings === observedContainers) return false;
  const identities = new Set(findings.map(row => JSON.stringify([row.namespace, row.pod, row.uid, row.container])));
  // Each container has one observation, and each confirmed reason has at least two.
  const minimumObservations =
    observedContainers + totalFindings + findings.reduce((sum, row) => sum + row.samples - 2, 0);
  return identities.size === findings.length && observations >= minimumObservations;
}

export function parseServiceInfrastructureInsights(
  input: unknown,
  window: ExactTimeWindow
): ServiceInfrastructureInsights {
  return insights
    .refine(consistentCoverage)
    .refine(
      data =>
        data.start === window.from &&
        data.end === window.to &&
        data.start < data.end &&
        data.findings.every(
          row =>
            data.start <= row.firstSeenAt &&
            row.firstSeenAt < row.seenAt &&
            row.seenAt <= data.end &&
            row.samples <= row.seenAt - row.firstSeenAt + 1
        )
    )
    .parse(input);
}
