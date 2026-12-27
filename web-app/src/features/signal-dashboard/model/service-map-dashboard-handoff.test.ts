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

import { describe, it, expect } from 'vitest';
import { dashboardGrids, parseHertzBeatDashboardDocument } from '@/platform/perses';
import { appendDashboardHandoff, readDashboardPanelHandoff } from './signal-dashboard-handoff';

const route =
  '/topology?depth=2&sourceKind=otlp-trace-call&environment=stage&centerService=checkout&centerNamespace=shop&direction=upstream&start=1000&end=2000&timeZone=UTC&nodeId=a';
const handoff = { version: 1, serviceMapTitle: 'Service map', timeWindow: { from: 1000, to: 2000 }, returnTo: route };
describe('service call map handoff', () => {
  it('keeps deployment scope, filters and direction but leaves time and selection in the return link', () => {
    const value = readDashboardPanelHandoff(handoff)!;
    expect(value?.returnTo).toBe(route);
    const doc = value.document;
    expect(doc.spec.timezone).toBe('UTC');
    expect(doc.spec.panels.map!.spec).toMatchObject({
      display: { name: 'Service map' },
      queries: [],
      plugin: { kind: 'HertzBeatServiceMap' }
    });
    expect(doc.spec.panels.map!.spec.plugin.spec).toEqual({
      version: 1,
      sourceKind: 'otlp-trace-call',
      depth: 2,
      environment: 'stage',
      centerService: 'checkout',
      centerNamespace: 'shop',
      direction: 'upstream'
    });
    const twice = appendDashboardHandoff(doc, doc)!;
    expect(Object.keys(parseHertzBeatDashboardDocument(twice).spec.panels)).toHaveLength(2);
    expect(dashboardGrids(twice.spec.layouts)[0]!.items.map(item => item.width)).toEqual([24, 24]);
  });
  it('preserves unknown health but rejects transient request fields and mismatched queries', () => {
    const doc = readDashboardPanelHandoff(handoff)!.document;
    const spec = doc.spec.panels.map!.spec;
    Object.assign(spec.plugin.spec, { monitorHealth: 'unknown', nodeOrigin: 'inferred', technology: 'redis' });
    expect(() => parseHertzBeatDashboardDocument(doc)).not.toThrow();
    for (const patch of [
      { version: 2 },
      { monitorHealth: 'sunny' },
      { start: 123 },
      { after: 'private' },
      { sourceKind: 'entity-relation' }
    ]) {
      const candidate = structuredClone(doc);
      Object.assign(candidate.spec.panels.map!.spec.plugin.spec, patch);
      expect(() => parseHertzBeatDashboardDocument(candidate)).toThrow();
    }
    expect(readDashboardPanelHandoff({ ...handoff, document: doc })).toBeUndefined();
    expect(
      readDashboardPanelHandoff({
        ...handoff,
        serviceMapTitle: undefined,
        document: doc,
        returnTo: '/explore?signal=logs&start=1000&end=2000&timeZone=UTC'
      })
    ).toBeUndefined();
  });
  it('round-trips only recognized map display filters without binding them to the API or to the initial window', () => {
    const filters = {
      nodeOrigin: 'reported',
      technology: 'JVM',
      team: 'Platform',
      monitorHealth: 'degraded',
      deployment: 'deployedInWindow',
      incidentState: 'resolved',
      groupBy: 'application'
    };
    const returnTo = route + '&' + new URLSearchParams(filters).toString();
    const result = readDashboardPanelHandoff({ ...handoff, returnTo });
    expect(result?.document.spec.panels.map!.spec.plugin.spec).toMatchObject(filters);
    expect(result?.returnTo).toBe(returnTo);
    for (const suffix of [
      '&nodeOrigin=invented',
      '&groupBy=name',
      '&team=',
      '&team=A&team=B',
      '&search=' + 'x'.repeat(129)
    ]) {
      expect(readDashboardPanelHandoff({ ...handoff, returnTo: route + suffix })).toBeUndefined();
    }
  });
  it('accepts the map history boundary independently of the one day signal limit', () => {
    const source = (days: number) => {
      const to = 1000 + days * 86_400_000;
      return readDashboardPanelHandoff({
        ...handoff,
        timeWindow: { from: 1000, to },
        returnTo: route.replace('end=2000', 'end=' + to)
      });
    };
    expect(source(30)?.timeWindow.from).toBe(1000);
    expect(source(31)).toBeUndefined();
  });
  it.each([
    route.replace('end=2000', 'end=2001'),
    route.replace('otlp-trace-call', 'entity-relation'),
    route.replace('timeZone=UTC', 'timeZone=bad'),
    route + '&start=1000',
    route + '&extra=ignored',
    route + '#another',
    '//example.invalid' + route,
    route.replace('upstream', 'invalid')
  ])('rejects an inconsistent source %s', returnTo => {
    expect(readDashboardPanelHandoff({ ...handoff, returnTo })).toBeUndefined();
  });
});
