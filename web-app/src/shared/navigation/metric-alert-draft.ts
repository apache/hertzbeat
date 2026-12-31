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

export const PERIODIC_METRIC_EXPRESSION_LIMIT = 8192;

const graphDraft = z.object({
  name: z.string().trim().min(1).max(100),
  expression: z.string().trim().min(1).max(PERIODIC_METRIC_EXPRESSION_LIMIT),
  unit: z.string().max(128).optional(),
  source: z.literal('self').optional(),
  datasource: z.literal('metric_window').optional(),
  provider: z.string().trim().min(1).max(100),
  returnTo: z.string().refine(isMetricReturnPath)
});

export type MetricAlertDraft = z.infer<typeof graphDraft>;

export function readMetricAlertDraft(state: unknown) {
  const parsed = z.object({ metricAlert: graphDraft }).safeParse(state);
  return parsed.success ? parsed.data.metricAlert : undefined;
}

function isMetricReturnPath(path: string) {
  if (!path.startsWith('/explore?')) return false;
  const url = new URL(path, 'https://hertzbeat.invalid');
  return url.pathname === '/explore' && url.searchParams.get('signal') === 'metrics';
}
