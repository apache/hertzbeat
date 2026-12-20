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

import { expect, it } from 'vitest';
import { catalogServiceIdentity } from './catalog-service-identity';
const service = { id: 9, type: 'service', name: 'checkout', namespace: 'shops', environment: 'prod' };
const otlp = { ...service, source: 'otel_resource' };
const identity = { identityType: 'otel', identityKey: 'service.name', identityValue: 'observed-name' };
it('keeps non-services and derived OTLP aliases outside dependency decisions', () => {
  expect(catalogServiceIdentity({ ...service, type: 'host' }, [identity])).toBeUndefined();
  expect(catalogServiceIdentity(otlp, [{ ...identity, identityType: 'derived' }])).toBeUndefined();
});
it('distinguishes a catalog scope, OTLP identity and a selected deployment', () => {
  expect(catalogServiceIdentity(service, [])).toEqual({ name: 'checkout', namespace: 'shops', environment: 'prod' });
  expect(
    catalogServiceIdentity(otlp, [identity, { ...identity, primaryIdentity: true, identityValue: 'primary' }])
  ).toMatchObject({ name: 'primary', environment: 'prod' });
  expect(
    catalogServiceIdentity(service, [identity], {
      serviceName: 'catalog-deployment',
      serviceNamespace: 'shop-v2',
      environment: 'qa',
      start: 1200,
      end: 1300,
      timeZone: 'UTC'
    })
  ).toEqual({ name: 'catalog-deployment', namespace: 'shop-v2', environment: 'qa' });
});
