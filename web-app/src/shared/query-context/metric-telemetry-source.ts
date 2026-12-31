/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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

export const metricTelemetryMode = z.enum(['native', 'combined']);
export type MetricTelemetryMode = z.infer<typeof metricTelemetryMode>;
export const metricTelemetryContext = {
  semanticMode: metricTelemetryMode.optional(),
  semanticMetric: z.string().min(1).optional(),
  equivalentMetrics: z.array(z.string().min(1)).optional()
};

export function matchesMetricTelemetry(
  mode: MetricTelemetryMode | undefined,
  name: string,
  result: {
    queryMode: string | null;
    context: {
      semanticMode?: MetricTelemetryMode | undefined;
      semanticMetric?: string | undefined;
      equivalentMetrics?: string[] | undefined;
    } | null;
  }
) {
  if (mode !== 'combined') return result.queryMode !== 'semantic';
  return (
    result.queryMode === 'semantic' &&
    result.context?.semanticMode === 'combined' &&
    result.context.semanticMetric === name.trim().replaceAll('.', '_').replaceAll(/_+/gu, '_') &&
    Boolean(result.context.equivalentMetrics?.length)
  );
}
