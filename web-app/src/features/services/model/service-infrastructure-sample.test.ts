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

import { expect, it } from 'vitest';
import { buildInfrastructureSamplePath } from './service-infrastructure-sample';

it('preserves the measured container series and returns to its service window', () => {
  const source = {
    observed: true,
    serviceName: 'orders',
    environment: 'prod',
    start: 1000,
    end: 9000,
    timeZone: 'Asia/Shanghai'
  };
  const scope = new URLSearchParams({ serviceName: 'orders', environment: 'prod', start: '1000', end: '9000' });
  const row = { namespace: 'blue', pod: 'canary', uid: 'abc123', container: 'app', reason: 'CrashLoopBackOff' };
  const url = new URL(buildInfrastructureSamplePath(source, scope.toString(), row), 'https://test.invalid');
  expect(url.pathname).toBe('/explore');
  expect(url.searchParams.get('signal')).toBe('metrics');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    serviceName: 'orders',
    environment: 'prod',
    query: 'kube_pod_container_status_waiting_reason',
    start: '1000',
    end: '9000',
    timeZone: 'Asia/Shanghai'
  });
  for (const matcher of [
    'service_namespace=""',
    'pod="canary"',
    'uid="abc123"',
    'container="app"',
    'namespace="blue"',
    'reason="CrashLoopBackOff"'
  ]) {
    expect(url.searchParams.get('metricFilter')).toContain(matcher);
  }
  expect(url.searchParams.has('entityId')).toBe(false);
  const back = new URL(url.searchParams.get('servicesReturnTo')!, url);
  expect(back.searchParams.get('observed')).toBe('true');
  expect(back.searchParams.get('serviceName')).toBe('orders');
  expect(back.searchParams.get('environment')).toBe('prod');
  expect(back.searchParams.get('end')).toBe('9000');
  expect(back.searchParams.get('insightSource')).toBe('infrastructure');
});
