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

import {
  buildEntityDiscoveryCreatePath,
  defaultEntityDiscoveryQuery,
  readEntityDiscoveryCreateSource,
  readEntityDiscoveryQuery,
  safeEntityDiscoveryPath,
  writeEntityDiscoveryQuery
} from './entity-discovery-model';

describe('entity discovery query', () => {
  it('normalizes search and page bounds without retaining sensitive query data', () => {
    const query = readEntityDiscoveryQuery(
      new URLSearchParams({ search: `  ${'x'.repeat(240)}  `, pageIndex: '-1', pageSize: '99', token: 'private' })
    );
    expect(query).toEqual({ ...defaultEntityDiscoveryQuery, search: 'x'.repeat(200) });
    const serialized = writeEntityDiscoveryQuery(query).toString();
    expect(serialized).toContain(`search=${'x'.repeat(200)}`);
    expect(serialized).not.toContain('private');
    expect(serialized).not.toContain('token');
  });

  it('keeps valid zero-based paging and canonicalizes safe discovery return paths', () => {
    const query = readEntityDiscoveryQuery(new URLSearchParams('search=mysql&pageIndex=2&pageSize=25'));
    expect(query).toEqual({ search: 'mysql', pageIndex: 2, pageSize: 25 });
    expect(safeEntityDiscoveryPath('/entities/discovery?search=mysql&pageIndex=2&pageSize=25&token=private')).toBe(
      '/entities/discovery?pageIndex=2&pageSize=25&search=mysql'
    );
    expect(safeEntityDiscoveryPath('//[')).toBe('/entities/discovery');
    expect(safeEntityDiscoveryPath('https://evil.example/entities/discovery')).toBe('/entities/discovery');
    expect(safeEntityDiscoveryPath('//')).toBe('/entities/discovery');
    expect(safeEntityDiscoveryPath('//[::1')).toBe('/entities/discovery');
    expect(safeEntityDiscoveryPath('//evil.example/entities/discovery?search=mysql')).toBe('/entities/discovery');
  });

  it('carries only a bounded monitor identity into the low-friction create handoff', () => {
    const path = buildEntityDiscoveryCreatePath(
      { search: 'mysql', pageIndex: 0, pageSize: 8 },
      '/entities?type=database',
      { id: 3, name: '  primary database  ', app: 'mysql', instance: 'db:3306', status: 1 }
    );
    const url = new URL(path, 'https://hertzbeat.local');

    expect(readEntityDiscoveryCreateSource(url.searchParams)).toEqual({
      monitorId: 3,
      monitorName: 'primary database'
    });
    expect(path).not.toContain('db%3A3306');
    expect(url.searchParams.has('sourceMonitorApp')).toBe(false);
    expect(
      readEntityDiscoveryCreateSource(new URLSearchParams('sourceMonitorId=0&sourceMonitorName=private'))
    ).toBeUndefined();
    expect(
      readEntityDiscoveryCreateSource(
        new URLSearchParams({ sourceMonitorId: '3', sourceMonitorName: 'control\u0001name' })
      )
    ).toBeUndefined();
  });
});
