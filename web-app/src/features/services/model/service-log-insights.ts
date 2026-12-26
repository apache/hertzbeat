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
import { LOG_RECORD_UID_PATTERN } from '@/shared/query-context/log-record-uid';

const count = z.number().int().nonnegative().safe();
const population = z.object({ logs: count.positive(), errors: count }).refine(row => row.errors <= row.logs);
const finding = z.object({
  kind: z.literal('ERROR_RATE'),
  dimension: z.string().min(1),
  value: z.string().min(1),
  cohort: population,
  comparison: population,
  logRecordUid: z.string().regex(LOG_RECORD_UID_PATTERN),
  seenAt: count
});
const insights = z.object({
  start: count,
  end: count,
  status: z.enum(['NO_DATA', 'INSUFFICIENT_DATA', 'READY']),
  logs: count,
  classifiedLogs: count,
  errors: count.nullable(),
  comparableGroups: count,
  totalFindings: count,
  findings: z.array(finding)
});

export type ServiceLogInsights = z.output<typeof insights>;

function consistentStatus(data: ServiceLogInsights) {
  if (data.status === 'NO_DATA') return data.logs === 0 && data.comparableGroups === 0;
  if (data.status === 'READY') return data.classifiedLogs > 0 && data.comparableGroups > 0;
  return data.logs > 0 && (data.comparableGroups === 0 || data.findings.length < data.totalFindings);
}

export function parseServiceLogInsights(input: unknown, window: ExactTimeWindow): ServiceLogInsights {
  return insights
    .refine(data => {
      return (
        consistentStatus(data) &&
        data.classifiedLogs <= data.logs &&
        (data.classifiedLogs === 0 ? data.errors === null : data.errors !== null) &&
        (data.errors ?? 0) <= data.classifiedLogs &&
        data.totalFindings >= data.findings.length &&
        (data.totalFindings === 0 || data.comparableGroups > 0)
      );
    })
    .refine(
      data =>
        data.start === window.from &&
        data.end === window.to &&
        data.findings.every(
          row =>
            row.seenAt >= window.from &&
            row.seenAt <= window.to &&
            row.cohort.logs + row.comparison.logs === data.classifiedLogs &&
            row.cohort.errors > 0 &&
            row.cohort.errors + row.comparison.errors === data.errors
        )
    )
    .parse(input);
}
