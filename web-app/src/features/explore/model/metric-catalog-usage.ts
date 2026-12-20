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
import { buildAlertRuleEditPath } from '@/shared/navigation/app-paths';
import { buildSignalDashboardPath } from '@/shared/navigation/signal-dashboard-paths';

export type MetricUsageKind = 'dashboards' | 'alerts';
const pageSchema = z.object({
  items: z
    .array(z.object({ key: z.string(), title: z.string(), locations: z.array(z.string().min(1)).nonempty() }))
    .max(24),
  nextAfter: z.number().int().positive().safe().nullable(),
  incomplete: z.boolean()
});

export function parseMetricUsage(raw: unknown, kind: MetricUsageKind, after: number) {
  const page = pageSchema.parse(raw);
  if (
    (page.nextAfter !== null && page.nextAfter <= after) ||
    new Set(page.items.map(i => i.key)).size !== page.items.length
  )
    throw new Error('Invalid metric usage continuation');
  const items = page.items.map(item => {
    if (kind === 'dashboards') return { ...item, href: buildSignalDashboardPath(item.key) };
    const id = Number(item.key);
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== item.key) throw new Error('Invalid rule identity');
    return { ...item, href: buildAlertRuleEditPath(id) };
  });
  return { ...page, items };
}

/** A reported relative file can be linked only at an unambiguous repository and immutable revision. */
export function metricFilePermalink(file: string, line: string | undefined, repository: string, revision: string) {
  const remote = repository.replace(/\.git\/?$/u, '');
  const repo = /^https:\/\/(github\.com|gitlab\.com)\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+?)\/?$/u.exec(remote);
  const parts = file.split('/');
  if (
    !repo ||
    !/^(?:[a-f\d]{40}|[a-f\d]{64})$/iu.test(revision) ||
    !parts.every(validPathSegment) ||
    !validRepository(repo[1]!, repo[2]!)
  )
    return undefined;
  if (line !== undefined && !/^[1-9]\d*$/u.test(line)) return undefined;
  const route = repo[1] === 'gitlab.com' ? '-/blob' : 'blob';
  return `https://${repo[1]}/${repo[2]}/${route}/${revision}/${parts.map(encodeURIComponent).join('/')}${line ? '#L' + line : ''}`;
}

function validRepository(host: string, repository: string) {
  const parts = repository.split('/');
  return (host !== 'github.com' || parts.length === 2) && parts.every(p => p !== '.' && p !== '..' && p !== '-');
}

function validPathSegment(part: string) {
  return (
    part !== '' &&
    part !== '.' &&
    part !== '..' &&
    !/[\\:]/u.test(part) &&
    Array.from(part).every(c => c.charCodeAt(0) >= 32)
  );
}
