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
  changeTopologyScope,
  clearTopologyScopePatch,
  hasTopologyScopeRestrictions,
  TopologyContractError,
  parseTopologyQuery,
  topologyDefaultHideInternal,
  withTopologyPageDefaults,
  writeTopologyQuery
} from './topology-model';
import { materializeTopologyInvestigation } from './topology-agent-handoff';

describe('topology query model', () => {
  it('parses every explicit backend input and reuses an exact complete time window', () => {
    const query = parseTopologyQuery(
      new URLSearchParams(
        'focusEntityId=10&depth=2&environment=%20prod%20&sourceKind=entity-relation&start=1000&end=2000' +
          '&relationType=depends_on&hideInternal=false&pageIndex=1&pageSize=25'
      )
    );
    expect(query).toEqual({
      focusEntityId: 10,
      depth: 2,
      environment: 'prod',
      sourceKind: 'entity-relation',
      window: { from: 1000, to: 2000 },
      relationType: 'depends_on',
      hideInternal: false,
      pageIndex: 1,
      pageSize: 25
    });
    expect(writeTopologyQuery(query).toString()).toBe(
      'focusEntityId=10&depth=2&environment=prod&sourceKind=entity-relation&start=1000&end=2000' +
        '&relationType=depends_on&hideInternal=false&pageIndex=1&pageSize=25'
    );
  });

  it('defaults depth and omits empty optional filters without inventing a window', () => {
    const query = parseTopologyQuery(new URLSearchParams('environment=%20&sourceKind=&relationType=%20'));
    expect(query).toEqual({ depth: 1 });
    expect(writeTopologyQuery(query).toString()).toBe('depth=1');
  });

  it('round-trips explicit unknown monitor health in service map scope', () => {
    const query = parseTopologyQuery(new URLSearchParams('depth=1&sourceKind=otlp-trace-call&monitorHealth=unknown'));
    expect(query).toEqual({ depth: 1, sourceKind: 'otlp-trace-call', monitorHealth: 'unknown' });
    expect(writeTopologyQuery(query).toString()).toBe('depth=1&sourceKind=otlp-trace-call&monitorHealth=unknown');
  });

  it('applies the bounded first edge page before every ordinary request', () => {
    expect(withTopologyPageDefaults({ depth: 1 })).toEqual({ depth: 1, pageIndex: 0, pageSize: 25 });
  });

  it('matches the backend default for each topology endpoint when hideInternal is omitted', () => {
    expect(topologyDefaultHideInternal('otlp-trace-call')).toBe(true);
    expect(topologyDefaultHideInternal('entity-relation')).toBe(false);
    expect(topologyDefaultHideInternal(undefined)).toBe(false);
  });

  it.each(['otlp-trace-call', 'entity-relation'])('keeps the catalog view %s when clearing its filters', sourceKind => {
    const query = { depth: 1 as const, sourceKind };
    expect(hasTopologyScopeRestrictions(query)).toBe(false);
    expect(hasTopologyScopeRestrictions({ ...query, environment: 'prod' })).toBe(true);
    expect(changeTopologyScope({ ...query, environment: 'prod' }, clearTopologyScopePatch(sourceKind))).toEqual({
      ...query,
      pageIndex: 0
    });
  });

  it('clears selected deployments, service facets and relation cursors without changing time or grouping', () => {
    const query = parseTopologyQuery(
      new URLSearchParams(
        'sourceKind=otlp-trace-call&start=1000&end=3000&timeZone=UTC&depth=1&groupBy=team&search=cart&monitorHealth=healthy&centerNodeId=5&centerService=cart&centerNamespace=shop&direction=upstream&after=00000000-0000-4000-8000-000000000001.d' +
          '0'.repeat(64)
      )
    );
    const cleared = changeTopologyScope(query, clearTopologyScopePatch(query.sourceKind));
    expect(cleared).toEqual({
      sourceKind: 'otlp-trace-call',
      depth: 1,
      pageIndex: 0,
      groupBy: 'team',
      timeZone: 'UTC',
      window: { from: 1000, to: 3000 }
    });
    expect(hasTopologyScopeRestrictions(cleared)).toBe(false);
    expect(hasTopologyScopeRestrictions({ ...cleared, monitorHealth: 'unknown' })).toBe(true);
    expect(hasTopologyScopeRestrictions({ ...cleared, centerService: 'cart' })).toBe(true);
  });

  it('distinguishes constrained empty scopes and clears every result-limiting field canonically', () => {
    const constrained = {
      depth: 2 as const,
      focusEntityId: 7,
      environment: 'prod',
      sourceKind: 'otel',
      relationType: 'calls',
      hideInternal: true,
      pageIndex: 4,
      pageSize: 50
    };

    expect(hasTopologyScopeRestrictions({ depth: 1, pageIndex: 0, pageSize: 25 })).toBe(false);
    expect(hasTopologyScopeRestrictions({ depth: 1, hideInternal: false, pageIndex: 0, pageSize: 25 })).toBe(false);
    expect(hasTopologyScopeRestrictions(constrained)).toBe(true);
    expect(changeTopologyScope(constrained, clearTopologyScopePatch())).toEqual({
      depth: 2,
      pageIndex: 0,
      pageSize: 50
    });
  });

  it('removes cleared optional scope fields instead of retaining undefined properties', () => {
    const query = changeTopologyScope(
      { depth: 2, focusEntityId: 10, environment: 'prod', pageIndex: 4, pageSize: 50 },
      { focusEntityId: undefined, environment: undefined }
    );
    expect(query).toEqual({ depth: 2, pageIndex: 0, pageSize: 50 });
    expect(query).not.toHaveProperty('focusEntityId');
    expect(query).not.toHaveProperty('environment');
  });

  it.each([
    'focusEntityId=0',
    'focusEntityId=9007199254740992',
    'depth=0',
    'depth=3',
    'hideInternal=yes',
    'pageIndex=-1',
    'pageIndex=2147483648',
    'pageSize=0',
    'pageSize=201',
    'start=1000',
    'end=2000',
    'start=2000&end=1000'
  ])('rejects invalid request input %s', value => {
    expect(() => parseTopologyQuery(new URLSearchParams(value))).toThrow(TopologyContractError);
  });

  it('rejects an invalid runtime boolean instead of serializing a typed escape', () => {
    const query = { depth: 1 as const, hideInternal: 'yes' as unknown as boolean };
    expect(() => writeTopologyQuery(query)).toThrow(TopologyContractError);
  });

  it('parses and writes mutually exclusive node and edge inspector selection', async () => {
    const model = await import('./topology-model');
    expect(model.parseTopologySelection(new URLSearchParams('nodeId=service%3Acheckout'))).toEqual({
      kind: 'node',
      nodeId: 'service:checkout'
    });
    expect(model.parseTopologySelection(new URLSearchParams('edgeId=calls%3Aorders'))).toEqual({
      kind: 'edge',
      edgeId: 'calls:orders'
    });
    expect(() => model.parseTopologySelection(new URLSearchParams('nodeId=one&edgeId=two'))).toThrow(
      TopologyContractError
    );

    const node = model.writeTopologySelection(new URLSearchParams('depth=2&edgeId=old'), {
      kind: 'node',
      nodeId: 'service:checkout'
    });
    expect(node.toString()).toBe('depth=2&nodeId=service%3Acheckout');
    expect(model.writeTopologySelection(node, { kind: 'none' }).toString()).toBe('depth=2');
  });

  it('materializes the exact focused graph request and selected node for an Agent handoff', () => {
    expect(
      materializeTopologyInvestigation(
        {
          pathname: '/topology',
          search:
            '?focusEntityId=10&depth=2&environment=prod&sourceKind=otlp-trace-call' +
            '&relationType=trace-call&hideInternal=true&pageIndex=1&pageSize=50&nodeId=entity%3A10'
        },
        { from: 1_000, to: 2_000 }
      )
    ).toEqual({
      topology: {
        rootEntityId: 10,
        nodeId: 'entity:10',
        depth: 2,
        environment: 'prod',
        sourceKind: 'otlp-trace-call',
        start: 1_000,
        end: 2_000,
        relationType: 'trace-call',
        hideInternal: true,
        pageIndex: 1,
        pageSize: 50
      }
    });
  });

  it('uses an explicit route window and rejects scopes the exact Agent tool cannot execute', () => {
    expect(
      materializeTopologyInvestigation(
        {
          pathname: '/topology',
          search: '?focusEntityId=10&depth=1&start=3000&end=4000&edgeId=edge%3A10'
        },
        { from: 1_000, to: 2_000 }
      )
    ).toMatchObject({
      topology: {
        rootEntityId: 10,
        edgeId: 'edge:10',
        sourceKind: 'entity-relation',
        start: 3_000,
        end: 4_000,
        hideInternal: false,
        pageIndex: 0,
        pageSize: 25
      }
    });

    for (const search of [
      '?depth=1',
      '?focusEntityId=10&sourceKind=unknown',
      '?focusEntityId=10&pageIndex=10001',
      '?focusEntityId=10&pageSize=200',
      `?focusEntityId=10&start=1&end=${7 * 24 * 60 * 60_000 + 2}`,
      `?focusEntityId=10&environment=${'a'.repeat(129)}`
    ]) {
      expect(
        materializeTopologyInvestigation({ pathname: '/topology', search }, { from: 1_000, to: 2_000 })
      ).toBeUndefined();
    }
    expect(
      materializeTopologyInvestigation(
        { pathname: '/entities/10', search: '?focusEntityId=10' },
        { from: 1_000, to: 2_000 }
      )
    ).toBeUndefined();
  });
});
