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
import { formatShortLocalTime } from '@/shared/time';
import { isLogRecordUid } from '@/shared/query-context/log-record-uid';
const count = z.number().int().safe().nonnegative();
const nanos = z
  .string()
  .regex(/^[1-9]\d{0,18}$/u)
  .refine(v => BigInt(v) <= 9223372036854775807n);
const issueStatus = z.enum(['open', 'reviewed', 'resolved', 'excluded']);
type IssueStatus = z.infer<typeof issueStatus>;
export type IssueAction = IssueStatus | 'claim' | 'unassign';
export const lifecycleSchema = z.object({
  editable: z.boolean(),
  timeline: z.object({
    status: issueStatus,
    owner: z.string().nullable(),
    revision: count,
    changes: z
      .array(
        z.object({
          revision: count.positive(),
          status: issueStatus,
          owner: z.string().nullable(),
          actor: z.string().nullable(),
          reason: z.enum(['manual', 'claim', 'unassign', 'inactive', 'regression']),
          changedNs: nanos,
          evidenceNs: nanos.nullable()
        })
      )
      .max(20)
  })
});
export type IssueTimeline = z.infer<typeof lifecycleSchema>['timeline'];
const impact = z.object({ unique: count, unidentified: count });
const summary = z
  .object({
    id: z.uuid(),
    service: z.string().min(1),
    type: z.string().nullable(),
    message: z.string().nullable(),
    frame: z.string().nullable(),
    explicitFingerprint: z.string().nullable(),
    occurrences: count,
    users: impact,
    sessions: impact,
    firstNs: nanos.nullable(),
    lastNs: nanos.nullable(),
    status: issueStatus.optional(),
    owner: z.string().nullable().optional()
  })
  .refine(
    v =>
      (v.occurrences === 0
        ? v.status === 'excluded' && v.firstNs === null && v.lastNs === null
        : v.firstNs !== null && v.lastNs !== null && BigInt(v.firstNs) <= BigInt(v.lastNs)) &&
      [v.users, v.sessions].every(i => i.unique + i.unidentified <= v.occurrences)
  );
export const issueListSchema = z
  .discriminatedUnion('state', [
    z.object({
      state: z.literal('ready'),
      errors: count,
      ungrouped: count,
      matchedIssues: count,
      items: z.array(summary).max(20)
    }),
    z.object({
      state: z.literal('over_budget'),
      errors: z.null(),
      ungrouped: z.null(),
      matchedIssues: z.null(),
      items: z.tuple([])
    })
  ])
  .refine(
    v =>
      v.state !== 'ready' ||
      (v.ungrouped <= v.errors &&
        v.items.length <= v.matchedIssues &&
        v.items.reduce((n, group) => n + group.occurrences, v.ungrouped) <= v.errors &&
        new Set(v.items.map(i => i.id)).size === v.items.length)
  );
const member = z
  .object({
    uid: z.string().nullable(),
    nanos,
    release: z.string().nullable(),
    message: z.string().nullable(),
    destination: z.enum(['ready', 'unresolved', 'unavailable'])
  })
  .refine(v => v.destination !== 'ready' || isLogRecordUid(v.uid));
export const issueDetailSchema = z
  .discriminatedUnion('state', [
    z.object({ state: z.literal('ready'), id: z.uuid(), occurrences: count, items: z.array(member).max(5) }),
    z.object({ state: z.enum(['missing', 'over_budget']), id: z.uuid(), occurrences: z.null(), items: z.tuple([]) })
  ])
  .refine(v => v.state !== 'ready' || v.items.length <= v.occurrences);

export type LogIssue = z.infer<typeof summary>;
export type IssueSample = z.infer<typeof member>;
export type IssueOrder = 'users' | 'sessions' | 'count' | 'first' | 'last';
export type IssueFilters = { filter: string; release: string; order: IssueOrder; excluded?: boolean };

export function issueTitle(issue: LogIssue) {
  return issue.message || issue.type || (issue.occurrences === 0 ? issue.id : issue.service);
}

export function formatIssueTime(nanos: string, timeZone: string | undefined) {
  return formatShortLocalTime(Number(BigInt(nanos) / 1_000_000n), { date: true, milliseconds: true, timeZone });
}
