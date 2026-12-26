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

import type { ExactTimeWindow } from '@/shared/query-context';
import type { CallMeasurements, TopologyNode } from './topology-contract';
export type ServiceTrendScope = {
  window: ExactTimeWindow;
  zone?: string | undefined;
  source: TopologyNode;
  hideInternal?: boolean | undefined;
  target?: TopologyNode | undefined;
};
export type CallBucket = {
  start: number;
  requests: number;
  errors: number;
  latencyP95Ms: number | null;
  measurements?: CallMeasurements | null | undefined;
};

export function serviceBucketClock(
  locale: string,
  zone: string | undefined,
  window: ExactTimeWindow,
  bucketMs: number
) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    ...(bucketMs < 60_000 && { second: '2-digit' }),
    ...(bucketMs < 1000 && { fractionalSecondDigits: 3 }),
    ...(window.to - window.from >= 86_400_000 && { month: 'short', day: 'numeric' })
  });
}
