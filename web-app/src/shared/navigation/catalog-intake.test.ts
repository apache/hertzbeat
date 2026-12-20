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

import { describe, expect, it } from 'vitest';
import { buildObservedRecordPath, readCatalogDeployment } from './catalog-deployment';
import { buildCatalogIntakePath, readCatalogIntake } from './catalog-intake';

describe('catalog intake handoff', () => {
  it('reopens a registered service in its observed deployment and exact window', () => {
    const deployment = {
      serviceName: 'payment',
      serviceNamespace: 'Shop',
      environment: 'test',
      start: 1000,
      end: 2000,
      timeZone: 'Asia/Shanghai'
    };
    const record = new URL(buildObservedRecordPath(19, deployment), 'https://example.test');
    expect(readCatalogDeployment(record.searchParams)).toEqual(deployment);
    const intake = new URL(
      buildCatalogIntakePath({ name: 'payment', namespace: 'Shop', environment: 'test' }, 19, deployment),
      'https://example.test'
    );
    expect(readCatalogIntake(intake.searchParams).returnPath).toBe(record.pathname + record.search);
  });

  it('round trips the exact identity and only returns to a local catalog record', () => {
    const url = new URL(
      buildCatalogIntakePath({ name: 'Pay', namespace: 'Shop', environment: 'stage' }, 19),
      'https://example.test'
    );
    url.searchParams.set('returnTo', 'https://example.invalid/private');
    url.searchParams.set('authorization', 'never-forward-this');
    expect(readCatalogIntake(url.searchParams)).toEqual({
      service: { name: 'Pay', namespace: 'Shop', environment: 'stage' },
      returnPath: '/entities/19'
    });
    url.searchParams.set('catalogEntity', '../other');
    expect(readCatalogIntake(url.searchParams).returnPath).toBe('/entities');
  });
});
