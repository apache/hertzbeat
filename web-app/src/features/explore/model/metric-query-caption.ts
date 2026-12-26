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

import type { MetricPlan } from '@/platform/perses';
import type { MetricExploreQuery } from './explore-query';

export function metricQueryCaption(query: MetricExploreQuery, plan?: MetricPlan, fallback?: string | null) {
  const clause = (metric: string | undefined, aggregation?: string, filter?: string, group?: string) =>
    [aggregation, metric && (filter ? `${metric}{${filter}}` : metric), group && `by (${group})`]
      .filter(Boolean)
      .join(' ');
  const expression = plan
    ? [
        ...plan.queries.map(
          row => `${row.refId.toUpperCase()} ${clause(row.metric, row.aggregation, row.metricFilter, row.groupBy)}`
        ),
        ...plan.formulas.map(row => `${row.id.toUpperCase()} = ${row.expression}`)
      ].join(' · ')
    : clause(query.query, query.aggregation, query.metricFilter, query.groupBy);
  return [expression || fallback, query.serviceName, query.environment].filter(Boolean).join(' · ');
}
