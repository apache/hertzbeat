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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAlertSummary } from '@/features/alert';
import { loadEntities, readEntityQuery } from '@/features/entity/queries';
import { loadMonitors } from '@/features/monitor';

const transport = vi.hoisted(() => ({ apiMessageGet: vi.fn() }));
vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessageGet: transport.apiMessageGet
}));

const emptyPage = { content: [], totalElements: 0, pageIndex: 0, pageSize: 10 };
const emptyAlerts = {
  total: 0,
  dealNum: 0,
  rate: 100,
  priorityWarningNum: 0,
  priorityCriticalNum: 0,
  priorityEmergencyNum: 0
};
const sources = ['monitors', 'alerts', 'services'] as const;
const invalidCases = ['null response', 'missing response', 'missing total', 'null total'] as const;

function invalidWire(source: (typeof sources)[number], kind: (typeof invalidCases)[number]) {
  if (kind === 'null response') return null;
  if (kind === 'missing response') return undefined;
  const wire = source === 'alerts' ? { ...emptyAlerts } : { ...emptyPage };
  const totalKey = source === 'alerts' ? 'total' : 'totalElements';
  if (kind === 'missing total') {
    return Object.fromEntries(Object.entries(wire).filter(([key]) => key !== totalKey));
  }
  return { ...wire, [totalKey]: null };
}

const reads = {
  monitors: () =>
    loadMonitors({
      search: '',
      app: '',
      status: '9',
      labels: '',
      sort: 'gmtUpdate',
      order: 'desc',
      pageIndex: 0,
      pageSize: 10
    }),
  alerts: () => loadAlertSummary(),
  services: () => loadEntities(readEntityQuery(new URLSearchParams({ type: 'service' })))
};

describe('Home data sources reject absent totals at the feature API boundary', () => {
  beforeEach(() => {
    transport.apiMessageGet.mockReset();
  });

  it.each(sources)('accepts an explicit zero from %s', async source => {
    transport.apiMessageGet.mockResolvedValue(source === 'alerts' ? emptyAlerts : emptyPage);
    await expect(reads[source]()).resolves.toMatchObject(source === 'alerts' ? { total: 0 } : { totalElements: 0 });
  });

  it.each(sources.flatMap(source => invalidCases.map(kind => ({ source, kind }))))(
    'rejects $source $kind without inventing zero',
    async ({ source, kind }) => {
      transport.apiMessageGet.mockResolvedValue(invalidWire(source, kind));
      await expect(reads[source]()).rejects.toThrow();
    }
  );
});
