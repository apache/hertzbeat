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

import { parseQueryContext, writeQueryContext } from '@/shared/query-context';
import { readEntityQuery, safeEntityListPath, writeEntityQuery, writeCatalogQuery } from './entity-query';

describe('entity query', () => {
  it('converges with the shell on filtered, paged catalog windows without extra history replaces', () => {
    const params = new URLSearchParams(
      'environment=prod&search=check&start=1000&end=61000&timeZone=Asia/Seoul&observedPage=2'
    );
    const next = writeCatalogQuery(params, readEntityQuery(params));
    expect(writeQueryContext(next, parseQueryContext(next)).toString()).toBe(next.toString());
    expect(writeCatalogQuery(next, readEntityQuery(next)).toString()).toBe(next.toString());
  });

  it('keeps only supported public filters and canonical paging', () => {
    const query = readEntityQuery(
      new URLSearchParams(
        'search=checkout&type=service&status=healthy&owner=sre&source=manual&environment=prod&' +
          'lifecycle=production&tier=tier1&system=commerce&sort=name&order=asc&pageIndex=2&pageSize=20&token=secret'
      )
    );

    expect(query).toEqual({
      search: 'checkout',
      type: 'service',
      status: 'healthy',
      owner: 'sre',
      source: 'manual',
      environment: 'prod',
      lifecycle: 'production',
      tier: 'tier1',
      system: 'commerce',
      sort: 'name',
      order: 'asc',
      pageIndex: 2,
      pageSize: 20
    });
    expect(writeEntityQuery(query).toString()).not.toContain('secret');
  });

  it('normalizes invalid controls and resets paging when a filter changes', () => {
    const query = readEntityQuery(new URLSearchParams('sort=private&order=sideways&pageIndex=-1&pageSize=999'));
    expect(query).toMatchObject({ sort: 'gmtUpdate', order: 'desc', pageIndex: 0, pageSize: 10 });
    expect(
      readEntityQuery(writeEntityQuery({ ...query, type: 'service', pageIndex: 4 }, { type: 'database' }))
    ).toMatchObject({
      type: 'database',
      pageIndex: 0
    });
  });

  it('rejects malformed and protocol-relative return paths without throwing', () => {
    expect(safeEntityListPath('//')).toBe('/entities');
    expect(safeEntityListPath('//[::1')).toBe('/entities');
    expect(safeEntityListPath('//evil.example/entities?search=prod')).toBe('/entities');
    expect(safeEntityListPath('/\\evil.example/entities?search=prod')).toBe('/entities');
  });
});
