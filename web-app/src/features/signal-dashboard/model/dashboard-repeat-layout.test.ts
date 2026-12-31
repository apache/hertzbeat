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
import { dashboardGrids, parseHertzBeatDashboardDocument } from '@/platform/perses';
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import { buildDashboardViewPath, readDashboardViewQuery } from './signal-dashboard-view-query';
import { dashboardDisplayItems } from './dashboard-repeat-layout';
import { dashboardListSelection, dashboardVariableScopes } from './dashboard-variable-values';

it('projects repeated panels into rows or columns without changing saved geometry', () => {
  const doc = parseHertzBeatDashboardDocument(fixture);
  const values = ['one', 'two', 'three', 'four', 'five'];
  doc.spec.variables = [
    {
      kind: 'ListVariable',
      spec: {
        name: 'environment',
        allowAllValue: true,
        allowMultiple: true,
        defaultValue: '$__all',
        plugin: { kind: 'StaticListVariable', spec: { values } }
      }
    }
  ];
  const item = dashboardGrids(doc.spec.layouts)[0]!.items[0]!;
  item.repeatVariable = { value: 'environment', alignment: 'horizontal', maxPer: 2 };
  const display = () => dashboardDisplayItems([item], doc, {}, false);
  expect(display().map(p => p.label)).toEqual(values);
  expect(display().map(p => p.y)).toEqual([0, 0, item.height, item.height, 2 * item.height]);
  const save = structuredClone(item);
  const narrow = dashboardDisplayItems([item], doc, {}, false, true);
  expect(narrow.map(p => [p.x, p.y, p.w])).toEqual(values.map((_, i) => [0, item.height * i, 24]));
  expect(item).toEqual(save);
  item.repeatVariable.alignment = 'vertical';
  expect(display().map(p => p.y)).toEqual([0, item.height, 0, item.height, 0]);
  expect(dashboardDisplayItems([item], doc, {}, true)).toHaveLength(1);
  expect(dashboardVariableScopes(doc, { environment: ['unknown'] }, new Set(['environment']))).toEqual([]);
});

it('switches directly between all values and individual selections', () => {
  expect(dashboardListSelection(['a', '$__all'], ['a'])).toBe('$__all');
  expect(dashboardListSelection(['$__all', 'b'], '$__all')).toEqual(['b']);
  expect(dashboardListSelection([], '$__all')).toEqual([]);
  expect(dashboardListSelection(['a', 'b'], ['b'])).toEqual(['a', 'b']);
});

it('applies explicit lists to a dashboard view and retires them when selecting all', () => {
  const applied = (serviceName: string | string[]) => {
    const path = buildDashboardViewPath('ops', { serviceName }, 'UTC', { window: { from: 1000, to: 3000 } });
    return readDashboardViewQuery(new URL(path, 'https://example.invalid').searchParams);
  };
  for (const selected of [['storefront', 'gateway'], ['gateway'], '$__all']) {
    expect(applied(selected)).toMatchObject({
      valid: true,
      variables: { serviceName: selected },
      window: { from: 1000, to: 3000 }
    });
  }
});

it('does not expand scalar variables as a list or inject an all marker into text', () => {
  const doc = parseHertzBeatDashboardDocument(fixture);
  expect(dashboardVariableScopes(doc, { environment: ['staging', 'local-proof'] }, new Set(['environment']))).toEqual(
    []
  );
  for (const serviceName of [['app', 'db'], '$__all'])
    expect(dashboardVariableScopes(doc, { serviceName }, new Set(['serviceName']))).toEqual([]);
});
