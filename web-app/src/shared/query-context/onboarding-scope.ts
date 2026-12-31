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
import type { QueryContext, SignalKind } from './query-context-model';

// The fragment labels the handoff in the browser without changing any query or stored signal.
export const onboardingDemoHash = '#onboarding-demo';

// Detection distinguishes an absent dimension from a wildcard. Preserve that distinction
// with predicates understood by both Explore and the corresponding signal APIs.
export function onboardingScopeFilter(signal: SignalKind, scope: QueryContext) {
  const missing: string[] = [];
  if (!scope.serviceNamespace) missing.push('service.namespace');
  if (!scope.environment) missing.push('deployment.environment.name');
  if (!scope.collectorId) missing.push('hertzbeat.collector.id');
  return signal === 'metrics'
    ? missing.map(key => key.replaceAll('.', '_') + '=~"^$"').join(',')
    : missing.map(key => key + ' NOT EXISTS').join(' AND ');
}
