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

import type { ReactNode } from 'react';
import type { ServiceInsightSignal } from '@/shared/navigation/services-path';
import type { ServiceRead } from '../model/services-model';

export type InsightSource = {
  value: ServiceInsightSignal;
  kind: ServiceRead<unknown>['kind'];
  count: number | undefined;
  results: ReactNode;
};

export function insightSource<T>(
  value: ServiceInsightSignal,
  read: ServiceRead<T>,
  count: (data: T) => number | undefined,
  render: (data: T) => ReactNode
): InsightSource {
  return read.kind === 'ready'
    ? { value, kind: read.kind, count: count(read.data), results: render(read.data) }
    : { value, kind: read.kind, count: undefined, results: null };
}
