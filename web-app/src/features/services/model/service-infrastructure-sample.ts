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

import { buildServicesPath, servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { buildInvestigationSignalHandoffPath, parseQueryContext } from '@/shared/query-context';

type ContainerLabels = { namespace: string; pod: string; uid: string; container: string; reason: string };

export function buildInfrastructureSamplePath(source: ServicesQuery, scope: string, row: ContainerLabels) {
  const window = servicesExactWindow(source);
  if (!window) throw new Error('Container evidence requires a bounded service window');
  const context = parseQueryContext(new URLSearchParams(scope));
  const path = buildInvestigationSignalHandoffPath('metrics', context, {
    ...window,
    timeZone: source.timeZone ?? 'UTC'
  });
  const url = new URL(path, 'https://hertzbeat.local');
  const matchers = ['namespace', 'pod', 'uid', 'container', 'reason'] as const;
  const filter = matchers.map(key => key + '=' + JSON.stringify(row[key]));
  if (!context.serviceNamespace) filter.push('service_namespace=""');
  if (!context.environment) filter.push('deployment_environment_name=""');
  url.searchParams.set('query', 'kube_pod_container_status_waiting_reason');
  url.searchParams.set('metricFilter', filter.join(', '));
  url.searchParams.set('aggregation', 'max');
  url.searchParams.set('groupBy', 'pod,container,reason');
  url.searchParams.set('step', String(Math.max(1, Math.ceil((window.to - window.from) / 240_000))));
  url.searchParams.set('servicesReturnTo', buildServicesPath({ ...source, insightSource: 'infrastructure' }));
  return url.pathname + url.search;
}
