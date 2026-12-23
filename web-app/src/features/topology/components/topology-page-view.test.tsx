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

import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { TopologyGraph } from '../model/topology-contract';
import {
  clearTopologyScopePatch,
  entityRelationTopologySource,
  serviceCallSource,
  topologyDefaultHideInternal
} from '../model/topology-model';
import type { TopologyCanvasProps, TopologyCanvasRuntimeState } from './topology-canvas';
import {
  buildTopologyPresentation,
  clearTopologySelection,
  clearTopologyHover,
  drilldownTopologyRow,
  emptyTopologyInteraction,
  hoverTopologyEdge,
  hoverTopologyNode,
  selectTopologyEdge,
  selectTopologyNode
} from '../model/topology-view-model';
import { TopologyPageView, type TopologyPageViewProps } from './topology-page-view';
import { useCompactTopologyInspector } from './use-compact-topology-inspector';

const canvasBoundary = vi.hoisted(() => ({ fit: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn() }));
vi.mock('./topology-canvas', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    TopologyCanvas: forwardRef(function CanvasBoundary(props: TopologyCanvasProps, ref) {
      useImperativeHandle(ref, () => canvasBoundary);
      return (
        <div data-testid="topology-canvas" data-interaction={JSON.stringify(props.interaction)}>
          <button onClick={() => props.onNodeSelect('node-1')}>canvas node</button>
          <button onClick={() => props.onEdgeSelect('edge-external')}>canvas edge</button>
          <button onClick={() => props.onNodeHover('node-1')}>canvas node hover</button>
          <button onClick={() => props.onNodeHover(null)}>canvas node leave</button>
          <button onClick={() => props.onEdgeHover('edge-external')}>canvas edge hover</button>
          <button onClick={() => props.onRuntimeStateChange({ kind: 'failure' })}>runtime failure</button>
        </div>
      );
    })
  };
});

describe('TopologyPageView evidence', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('keeps the active time trigger mounted as evidence arrives or disappears', () => {
    const state: TopologyPageViewProps['state'] = {
      ...baseState,
      fixedMapWindow: true,
      query: { depth: 1, sourceKind: serviceCallSource, window: { from: 1000, to: 5000 }, timeZone: 'UTC' }
    };
    const { rerender } = render(renderContent({ state: { ...state, evidence: { kind: 'loading' } } }));
    const trigger = screen.getByRole('button', { name: /Investigation time range/ });
    trigger.focus();
    rerender(renderContent({ state }));
    expect(trigger).toHaveFocus();
    rerender(renderContent({ state: { ...state, evidence: { kind: 'empty', scope: 'global', presentation } } }));
    expect(trigger).toHaveFocus();
  });

  it.each(['loading', 'empty', 'permission', 'unavailable', 'contract', 'error'] as const)(
    'renders %s as distinct non-ready evidence',
    kind => {
      renderView({ evidence: kind === 'empty' ? { kind, scope: 'global', presentation } : { kind } });
      const evidenceKey = kind === 'empty' ? 'emptyGlobal' : kind;
      expect(screen.getByText(i18n.t(`topology.evidence.${evidenceKey}`)).closest('[data-state]')).toHaveAttribute(
        'data-state',
        expectedTopologyState(kind)
      );
      expect(screen.queryByTestId('topology-canvas')).not.toBeInTheDocument();
      if (kind === 'permission') expect(screen.queryByRole('button')).not.toBeInTheDocument();
    }
  );

  it('keeps global no-evidence actionable without presenting it as a fault', () => {
    const onRefresh = vi.fn();
    const discoverResources = vi.fn();
    const configureTelemetry = vi.fn();
    render(
      renderContent({
        state: {
          ...baseState,
          evidence: { kind: 'empty', scope: 'global', presentation: emptyPresentation }
        },
        actions: { ...baseActions, discoverResources, configureTelemetry },
        onRefresh
      })
    );

    const panel = screen.getByText(i18n.t('topology.evidence.emptyGlobal')).closest('[data-state]');
    expect(panel).toHaveAttribute('data-state', 'empty');
    const discover = screen.getByRole('button', { name: i18n.t('topology.evidence.discoverResources') });
    const refresh = screen.getByRole('button', { name: i18n.t('common.refresh') });
    const configure = screen.getByRole('button', { name: i18n.t('topology.evidence.configureTelemetry') });
    expect(discover).toHaveClass('ant-btn-primary');
    expect(refresh).toHaveClass('ant-btn-link');
    expect(configure).toHaveClass('ant-btn-link');
    fireEvent.click(refresh);
    fireEvent.click(discover);
    fireEvent.click(configure);
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(discoverResources).toHaveBeenCalledOnce();
    expect(configureTelemetry).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: i18n.t('topology.evidence.clearScope') })).not.toBeInTheDocument();
  });

  it('can return to the first batch from an empty cursor without clearing the service scope', () => {
    const changeScope = vi.fn();
    render(
      renderContent({
        state: {
          ...baseState,
          query: { depth: 1, sourceKind: serviceCallSource, centerService: 'cart', after: 'cursor' },
          evidence: { kind: 'empty', scope: 'filtered', presentation: emptyPresentation }
        },
        actions: { ...baseActions, changeScope }
      })
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.firstBatch') }));
    expect(changeScope).toHaveBeenCalledWith({ after: undefined });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.evidence.clearScope') }));
    expect(changeScope).toHaveBeenCalledWith(clearTopologyScopePatch(serviceCallSource));
  });

  it('clears every invalidating filter from a constrained empty scope through changeScope', () => {
    const changeScope = vi.fn();
    render(
      renderContent({
        state: {
          ...baseState,
          query: {
            depth: 2,
            focusEntityId: 7,
            environment: 'prod',
            sourceKind: 'otel',
            relationType: 'calls',
            hideInternal: true,
            pageIndex: 3,
            pageSize: 25
          },
          evidence: { kind: 'empty', scope: 'filtered', presentation: emptyPresentation }
        },
        actions: { ...baseActions, changeScope }
      })
    );

    expect(screen.getByText(i18n.t('topology.evidence.emptyFiltered'))).toBeInTheDocument();
    const clearScope = screen.getByRole('button', { name: i18n.t('topology.evidence.clearScope') });
    expect(clearScope).toHaveClass('ant-btn-primary');
    expect(screen.getByRole('button', { name: i18n.t('common.refresh') })).toHaveClass('ant-btn-link');
    expect(screen.getByRole('button', { name: i18n.t('topology.evidence.configureTelemetry') })).toHaveClass(
      'ant-btn-link'
    );
    fireEvent.click(clearScope);
    expect(changeScope).toHaveBeenCalledWith(clearTopologyScopePatch());
  });

  it('keeps an unavailable trace source recoverable through retry or catalog relations', () => {
    const changeScope = vi.fn();
    const onRefresh = vi.fn();
    render(
      renderContent({
        state: { ...baseState, query: { ...baseState.query! }, evidence: { kind: 'unavailable' } },
        actions: { ...baseActions, changeScope },
        onRefresh
      })
    );

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.retry') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.evidence.useEntityRelations') }));

    expect(onRefresh).toHaveBeenCalledOnce();
    expect(changeScope).toHaveBeenCalledWith({ sourceKind: entityRelationTopologySource });
  });

  it('keeps canvas node selection linked to detail evidence in memory', () => {
    renderLinkedView();
    fireEvent.click(screen.getByRole('button', { name: 'canvas node' }));
    expect(screen.getAllByText('checkout').length).toBeGreaterThan(1);
    expect(screen.getByTestId('topology-canvas').dataset.interaction).toContain('"nodeId":"node-1"');
  });

  it.each([
    ['UTC', '20:59:37'],
    ['Asia/Seoul', '05:59:37']
  ])('explains the selected service health with its evaluation time in %s', async (timeZone, stamp) => {
    const graph = topologyGraph();
    const node = graph.nodes[0]!;
    const evaluatedAt = Date.UTC(2026, 11, 4, 20, 59, 37);
    node.observation = {
      name: node.entityName,
      namespace: node.namespace,
      environment: node.environment,
      profile: {
        technology: null,
        team: null,
        application: null,
        health: 'healthy',
        healthSource: 'monitor',
        evaluatedAt
      }
    };
    renderLinkedView({
      state: {
        ...baseState,
        query: {
          depth: 1,
          sourceKind: serviceCallSource,
          timeZone,
          window: { from: evaluatedAt - 60000, to: evaluatedAt }
        },
        evidence: { kind: 'ready', presentation: buildTopologyPresentation(graph) }
      }
    });
    fireEvent.click(screen.getByRole('button', { name: 'canvas node' }));
    const details = within(screen.getByRole('complementary'));
    const health = details.getByRole('button', { name: /Healthy.*Current monitors/ });
    expect(health).toHaveAccessibleName(expect.stringContaining(stamp));
    fireEvent.click(health);
    const explanation = await screen.findByRole('tooltip');
    expect(explanation).toHaveTextContent(i18n.t('serviceMap.monitor'));
    expect(explanation).toHaveTextContent(stamp);
  });

  it('keeps the compact inspector open and focuses the chosen relationship until it is closed', () => {
    useCompactViewport();
    renderLinkedView();
    const canvas = screen.getByTestId('topology-canvas');
    fireEvent.click(screen.getByRole('button', { name: 'canvas node' }));
    const drawer = screen.getByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: /payments\.example/ }));
    expect(screen.getByRole('dialog')).toBe(drawer);
    expect(within(drawer).getByRole('heading', { level: 4 })).toHaveFocus();
    expect(JSON.parse(canvas.dataset.interaction!).selected).toEqual({ kind: 'edge', edgeId: 'edge-external' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
    expect(JSON.parse(canvas.dataset.interaction!).selected).toEqual({ kind: 'none' });
  });

  it('keeps canvas edge hover and table drilldown linked in memory', () => {
    renderLinkedView();
    fireEvent.click(screen.getByRole('button', { name: 'canvas edge hover' }));
    expect(screen.getByRole('row', { name: /payments\.example/ }).className).toContain('topologyRowActive');
    fireEvent.click(screen.getByRole('row', { name: /payments\.example/ }));
    expect(screen.getAllByText('payments.example').length).toBeGreaterThan(1);
  });

  it('keeps selected table evidence active while delegating pointer and keyboard drilldown', () => {
    const drilldown = vi.fn();
    const hoverEdge = vi.fn();
    const clearHover = vi.fn();
    render(
      renderContent({
        interaction: {
          selected: { kind: 'edge', edgeId: 'edge-external' },
          hover: { kind: 'none' }
        },
        actions: { ...baseActions, drilldown, hoverEdge, clearHover }
      })
    );

    const evidenceTable = screen.getByRole('columnheader', { name: i18n.t('topology.table.kind') }).closest('table');
    if (!evidenceTable) throw new Error('The topology evidence table is missing.');
    const edgeRow = within(evidenceTable).getByRole('row', { name: /payments\.example/ });
    expect(edgeRow.className).toContain('topologyRowActive');
    fireEvent.mouseEnter(edgeRow);
    fireEvent.click(edgeRow);
    fireEvent.keyDown(edgeRow, { key: 'Enter' });
    fireEvent.mouseLeave(edgeRow);

    expect(hoverEdge).toHaveBeenCalledWith('edge-external');
    expect(drilldown).toHaveBeenCalledTimes(2);
    expect(drilldown).toHaveBeenLastCalledWith(expect.objectContaining({ edgeId: 'edge-external' }));
    expect(clearHover).toHaveBeenCalledOnce();
  });

  it('keeps the ready canvas mounted when runtime and refresh evidence change', () => {
    const view = render(renderContent({ runtimeState: { kind: 'ready' } }));
    const canvas = screen.getByTestId('topology-canvas');

    view.rerender(
      renderContent({
        state: {
          ...baseState,
          refreshFailure: { kind: 'unavailable' }
        },
        runtimeState: { kind: 'failure' }
      })
    );

    expect(screen.getByTestId('topology-canvas')).toBe(canvas);
    expect(screen.getByText(i18n.t('topology.evidence.refreshFailure'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('topology.evidence.runtimeFailure'))).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('starts with the complete scope filter collapsed and keeps canvas actions available', () => {
    renderLinkedView();
    const canvasFrame = screen.getByTestId('topology-canvas').parentElement;
    if (!canvasFrame) throw new Error('The topology canvas frame is missing.');

    expect(screen.queryByLabelText(i18n.t('topology.toolbar.focusEntity'))).not.toBeInTheDocument();
    expect(within(canvasFrame).getByRole('button', { name: i18n.t('topology.toolbar.filter') })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.getByRole('button', { name: i18n.t('topology.toolbar.fit') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('common.refresh') })).toBeInTheDocument();

    fireEvent.click(within(canvasFrame).getByRole('button', { name: i18n.t('topology.toolbar.filter') }));

    expect(within(canvasFrame).getByLabelText(i18n.t('topology.toolbar.focusEntity'))).toBeInTheDocument();
    expect(within(canvasFrame).getAllByLabelText(i18n.t('topology.toolbar.depth')).length).toBeGreaterThan(0);
    expect(within(canvasFrame).getByLabelText(i18n.t('topology.toolbar.environment'))).toBeInTheDocument();
    expect(within(canvasFrame).getByLabelText(i18n.t('topology.toolbar.sourceKind'))).toBeInTheDocument();
    expect(within(canvasFrame).getByLabelText(i18n.t('topology.toolbar.relationType'))).toBeInTheDocument();
    expect(within(canvasFrame).getByLabelText(i18n.t('topology.toolbar.hideInternal'))).toBeInTheDocument();
  });

  it('matches backend defaults for service relations and entity catalog routes while preserving overrides', () => {
    const changeScope = vi.fn();
    const { rerender } = render(
      renderContent({
        state: { ...baseState, query: { ...baseState.query!, sourceKind: serviceCallSource } },
        actions: { ...baseActions, changeScope }
      })
    );
    const canvasFrame = screen.getByTestId('topology-canvas').parentElement;
    if (!canvasFrame) throw new Error('The topology canvas frame is missing.');
    fireEvent.click(within(canvasFrame).getByRole('button', { name: i18n.t('topology.toolbar.filter') }));

    const toggle = within(canvasFrame).getByRole('switch', {
      name: i18n.t('topology.toolbar.hideInternal')
    });
    expect(topologyDefaultHideInternal(serviceCallSource)).toBe(true);
    expect(topologyDefaultHideInternal(entityRelationTopologySource)).toBe(false);
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(changeScope).toHaveBeenCalledWith({ hideInternal: false });

    rerender(
      renderContent({
        state: {
          ...baseState,
          query: { ...baseState.query!, sourceKind: serviceCallSource, hideInternal: false }
        },
        actions: { ...baseActions, changeScope }
      })
    );
    const explicitFalseFrame = screen.getByTestId('topology-canvas').parentElement;
    if (!explicitFalseFrame) throw new Error('The topology canvas frame is missing.');
    expect(
      within(explicitFalseFrame).getByRole('switch', {
        name: i18n.t('topology.toolbar.hideInternal')
      })
    ).not.toBeChecked();

    rerender(
      renderContent({
        state: {
          ...baseState,
          query: { ...baseState.query!, sourceKind: entityRelationTopologySource }
        },
        actions: { ...baseActions, changeScope }
      })
    );
    const entityCatalogFrame = screen.getByTestId('topology-canvas').parentElement;
    if (!entityCatalogFrame) throw new Error('The topology canvas frame is missing.');
    expect(
      within(entityCatalogFrame).getByRole('switch', {
        name: i18n.t('topology.toolbar.hideInternal')
      })
    ).not.toBeChecked();
  });

  it('pins the exact window when loading another cursor page and keeps it for the first batch', () => {
    const changeScope = vi.fn();
    const window = { from: 3_000, to: 4_000 };
    const cursor = topologyRelationCursor();
    const relationPresentation = buildTopologyPresentation({
      ...topologyGraph(),
      nextCursor: cursor
    });
    const { rerender } = render(
      renderContent({
        state: {
          ...baseState,
          query: {
            ...baseState.query!,
            sourceKind: serviceCallSource,
            centerService: 'cart',
            window
          },
          evidence: { kind: 'ready', presentation: relationPresentation }
        },
        actions: { ...baseActions, changeScope }
      })
    );

    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.loadRelations') }));
    expect(changeScope).toHaveBeenCalledWith({ after: cursor, window });

    rerender(
      renderContent({
        state: {
          ...baseState,
          query: {
            ...baseState.query!,
            sourceKind: serviceCallSource,
            centerService: 'cart',
            after: cursor,
            window
          },
          evidence: { kind: 'ready', presentation: relationPresentation }
        },
        actions: { ...baseActions, changeScope }
      })
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.firstBatch') }));
    expect(changeScope).toHaveBeenLastCalledWith({ after: undefined });
  });

  it('keeps zoom, fit, exact scale, and refresh controls inside the canvas surface', () => {
    const onFit = vi.fn();
    const onZoomIn = vi.fn();
    const onZoomOut = vi.fn();
    const onRefresh = vi.fn();
    render(renderContent({ scale: 1.4, onFit, onZoomIn, onZoomOut, onRefresh }));

    const canvasFrame = screen.getByTestId('topology-canvas').parentElement;
    if (!canvasFrame) throw new Error('The topology canvas frame is missing.');
    expect(within(canvasFrame).getByText('140%')).toBeInTheDocument();
    fireEvent.click(within(canvasFrame).getByRole('button', { name: i18n.t('topology.canvas.zoomOut') }));
    fireEvent.click(within(canvasFrame).getByRole('button', { name: i18n.t('topology.canvas.zoomIn') }));
    fireEvent.click(within(canvasFrame).getByRole('button', { name: i18n.t('topology.toolbar.fit') }));
    fireEvent.click(within(canvasFrame).getByRole('button', { name: i18n.t('common.refresh') }));

    expect(onZoomOut).toHaveBeenCalledOnce();
    expect(onZoomIn).toHaveBeenCalledOnce();
    expect(onFit).toHaveBeenCalledOnce();
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it('keeps the context band limited to real counts and the exact window', () => {
    renderLinkedView();
    const contextBand = screen.getByRole('banner');

    expect(document.querySelector('[data-hb-operational-page][data-mode="workspace"]')).toBeInTheDocument();
    expect(within(contextBand).getByText(i18n.t('topology.summary.displayedNodes'))).toBeInTheDocument();
    expect(within(contextBand).getByText(i18n.t('topology.summary.displayedEdges'))).toBeInTheDocument();
    expect(within(contextBand).getByText(i18n.t('topology.summary.window'))).toBeInTheDocument();
    expect(contextBand).not.toHaveTextContent('healthy');
    expect(contextBand).not.toHaveTextContent(i18n.t('topology.metrics.errorRate'));
  });

  it('labels displayed counts and explains each authoritative partial reason', () => {
    const partialPresentation = buildTopologyPresentation({
      ...topologyGraph(),
      partial: true,
      partialReasons: ['entity_seed_limit', 'edge_page'],
      edgePage: { pageIndex: 1, pageSize: 25, totalElements: 51, hasNext: true }
    });
    render(
      renderContent({
        state: {
          ...baseState,
          query: { ...baseState.query!, pageIndex: 1, pageSize: 25 },
          evidence: { kind: 'ready', presentation: partialPresentation }
        }
      })
    );

    expect(screen.getByText(i18n.t('topology.summary.displayedNodes'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('topology.summary.displayedEdges'))).toBeInTheDocument();
    const partialEvidence = screen.getByRole('alert');
    expect(partialEvidence).toHaveTextContent(i18n.t('topology.partial.entitySeedLimit'));
    expect(partialEvidence).toHaveTextContent(i18n.t('topology.partial.edgePage'));
  });

  it('keeps the evidence table interactive after collapsing and reopening its lower section', () => {
    renderLinkedView();
    const toggle = screen.getByRole('button', { name: i18n.t('topology.table.toggle') });

    expect(screen.getByRole('table')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const edgeRow = screen.getByRole('row', { name: /payments\.example/ });
    fireEvent.keyDown(edgeRow, { key: 'Enter' });
    expect(screen.getAllByText('payments.example').length).toBeGreaterThan(1);
  });

  it('opens compact node detail from canvas selection and clears selection when closed', () => {
    useCompactViewport();
    renderLinkedView();

    fireEvent.click(screen.getByRole('button', { name: 'canvas node' }));
    const drawer = screen.getByRole('dialog', { name: i18n.t('topology.detail.title') });
    expect(within(drawer).getByText('checkout')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: i18n.t('topology.detail.title') })).not.toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
    expect(JSON.parse(screen.getByTestId('topology-canvas').dataset.interaction!).selected).toEqual({ kind: 'none' });
    expect(screen.queryByRole('dialog', { name: i18n.t('topology.detail.title') })).not.toBeInTheDocument();
  });

  it('opens compact edge detail from canvas and table keyboard selection', () => {
    useCompactViewport();
    renderLinkedView();

    fireEvent.click(screen.getByRole('button', { name: 'canvas edge' }));
    expect(within(screen.getByRole('dialog')).getByText('payments.example')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));

    const edgeRow = screen.getByRole('row', { name: /payments\.example/ });
    fireEvent.keyDown(edgeRow, { key: 'Enter' });
    expect(within(screen.getByRole('dialog')).getByText('payments.example')).toBeInTheDocument();
  });

  it('keeps one companion rail and no duplicate drawer at wide viewport', () => {
    renderLinkedView();
    fireEvent.click(screen.getByRole('button', { name: 'canvas node' }));

    expect(screen.getByRole('complementary', { name: i18n.t('topology.detail.title') })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: i18n.t('topology.detail.title') })).not.toBeInTheDocument();
    expect(screen.getAllByText(i18n.t('topology.detail.title'))).toHaveLength(1);
  });

  it('delegates selected-node entity and exact-window signal actions', () => {
    const openEntity = vi.fn();
    const querySignals = vi.fn();
    renderLinkedView({
      state: {
        ...baseState,
        query: { ...baseState.query!, window: { from: 1_000, to: 2_000 } }
      },
      actions: { ...baseActions, openEntity, querySignals }
    });
    fireEvent.click(screen.getByRole('button', { name: 'canvas node' }));

    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.openEntity') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.querySignals') }));

    expect(openEntity).toHaveBeenCalledWith(1);
    for (const signal of ['logs', 'traces'] as const) {
      fireEvent.click(
        screen.getByRole('button', {
          name: i18n.t(signal === 'logs' ? 'entity.explore.logs' : 'entity.explore.traces')
        })
      );
      expect(querySignals).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'node-1', entityName: 'checkout' }),
        { from: 1_000, to: 2_000 },
        signal
      );
    }
    expect(querySignals).toHaveBeenCalledWith(expect.objectContaining({ id: 'node-1', entityName: 'checkout' }), {
      from: 1_000,
      to: 2_000
    });
  });

  it('labels and delegates selected-edge actions explicitly to the source entity', () => {
    const openEntity = vi.fn();
    const querySignals = vi.fn();
    renderLinkedView({
      state: {
        ...baseState,
        query: { ...baseState.query!, window: { from: 1_000, to: 2_000 } }
      },
      actions: { ...baseActions, openEntity, querySignals }
    });
    fireEvent.click(screen.getByRole('button', { name: 'canvas edge' }));

    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.openSourceEntity') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.querySourceSignals') }));

    expect(openEntity).toHaveBeenCalledWith(1);
    expect(querySignals).toHaveBeenCalledWith(expect.objectContaining({ id: 'node-1', entityName: 'checkout' }), {
      from: 1_000,
      to: 2_000
    });
  });

  it('switches inspector ownership on resize and removes its media listener on unmount', () => {
    const viewport = useViewport(false);
    const view = renderLinkedView();
    fireEvent.click(screen.getByRole('button', { name: 'canvas node' }));
    expect(screen.getByRole('complementary', { name: i18n.t('topology.detail.title') })).toBeInTheDocument();

    viewport.resize(true);
    expect(screen.getByRole('dialog', { name: i18n.t('topology.detail.title') })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: i18n.t('topology.detail.title') })).not.toBeInTheDocument();

    viewport.resize(false);
    expect(screen.getByRole('complementary', { name: i18n.t('topology.detail.title') })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: i18n.t('topology.detail.title') })).not.toBeInTheDocument();

    view.unmount();
    expect(viewport.compactListenerCount()).toBe(0);
  });

  it('falls back to the persistent rail when matchMedia is unavailable', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { result } = renderHook(() => useCompactTopologyInspector());
    expect(result.current).toBe(false);
  });

  it('clears canvas and table hover to the exact none interaction state', () => {
    renderLinkedView();
    const canvas = screen.getByTestId('topology-canvas');

    fireEvent.click(screen.getByRole('button', { name: 'canvas node hover' }));
    expect(JSON.parse(canvas.dataset.interaction!).hover).toEqual({ kind: 'node', nodeId: 'node-1' });
    fireEvent.click(screen.getByRole('button', { name: 'canvas node leave' }));
    expect(JSON.parse(canvas.dataset.interaction!).hover).toEqual({ kind: 'none' });

    const externalRow = screen.getByRole('row', { name: /payments\.example/ });
    fireEvent.mouseEnter(externalRow);
    expect(JSON.parse(canvas.dataset.interaction!).hover).toEqual({ kind: 'edge', edgeId: 'edge-external' });
    fireEvent.mouseLeave(externalRow);
    expect(JSON.parse(canvas.dataset.interaction!).hover).toEqual({ kind: 'none' });
  });

  it('renders nullable RED metrics as unavailable and preserves external-target evidence', () => {
    renderLinkedView();
    expect(screen.getAllByLabelText(i18n.t('topology.metrics.unavailable')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.getByRole('row', { name: /payments\.example/ })).toBeInTheDocument();
  });

  it('keeps runtime loading distinct and delegates fit to the canvas handle action', () => {
    const onFit = vi.fn();
    render(renderContent({ onFit }));
    expect(screen.getByText(i18n.t('topology.evidence.runtimeLoading'))).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.toolbar.fit') }));
    expect(onFit).toHaveBeenCalledOnce();
  });

  it('pages edge evidence only from authoritative hasNext and shows total page evidence', () => {
    const changePage = vi.fn();
    const finalPage = buildTopologyPresentation({
      ...topologyGraph(),
      partial: true,
      partialReasons: ['edge_page'],
      edgePage: { pageIndex: 0, pageSize: 1, totalElements: 1, hasNext: false }
    });
    render(
      renderContent({
        state: {
          ...baseState,
          query: { ...baseState.query!, pageSize: 1 },
          evidence: { kind: 'ready', presentation: finalPage }
        },
        actions: { ...baseActions, changePage }
      })
    );
    expect(screen.getByRole('button', { name: i18n.t('topology.pagination.previous') })).toBeDisabled();
    expect(screen.getByRole('button', { name: i18n.t('topology.pagination.next') })).toBeDisabled();
    expect(screen.getByText(i18n.t('topology.pagination.total', { total: 1 }))).toBeInTheDocument();
    expect(changePage).not.toHaveBeenCalled();
  });

  it('keeps a partial empty edge page inspectable and allows returning to the previous page', () => {
    const changePage = vi.fn();
    const emptyPage = buildTopologyPresentation({
      ...topologyGraph(),
      nodes: [],
      edges: [],
      partial: true,
      partialReasons: ['edge_page'],
      edgePage: { pageIndex: 2, pageSize: 25, totalElements: 30, hasNext: false }
    });
    render(
      renderContent({
        state: {
          ...baseState,
          query: { ...baseState.query!, pageIndex: 2, pageSize: 25 },
          evidence: { kind: 'ready', presentation: emptyPage }
        },
        actions: { ...baseActions, changePage }
      })
    );

    expect(screen.getByTestId('topology-canvas')).toBeInTheDocument();
    const previous = screen.getByRole('button', { name: i18n.t('topology.pagination.previous') });
    expect(previous).toBeEnabled();
    expect(screen.getByRole('button', { name: i18n.t('topology.pagination.next') })).toBeDisabled();
    fireEvent.click(previous);
    expect(changePage).toHaveBeenCalledWith(1, 25);
  });

  it('accepts only integer focus entity values at the input boundary', () => {
    const changeScope = vi.fn();
    render(renderContent({ actions: { ...baseActions, changeScope } }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.toolbar.filter') }));
    const input = screen.getByLabelText(i18n.t('topology.toolbar.focusEntity'));

    fireEvent.change(input, { target: { value: '7.5' } });
    fireEvent.blur(input);

    expect(changeScope).toHaveBeenCalled();
    changeScope.mock.calls.forEach(([patch]) => {
      if (patch.focusEntityId !== undefined) expect(Number.isInteger(patch.focusEntityId)).toBe(true);
    });
    expect(changeScope).toHaveBeenCalledWith({ focusEntityId: 7 });
  });

  it('shows the active exact window as compact localized time instead of epoch values', () => {
    const window = { from: 1_710_000_000_000, to: 1_710_003_600_000 };
    render(renderContent({ state: { ...baseState, query: { ...baseState.query!, window } } }));
    const statistic = screen.getByText(i18n.t('topology.summary.window')).parentElement;

    expect(statistic).not.toHaveTextContent(String(window.from));
    expect(statistic).not.toHaveTextContent(String(window.to));
    expect(statistic).not.toHaveTextContent('—');
  });

  it('keeps refresh failure over ready evidence and exposes runtime failure separately', () => {
    function Harness() {
      const [runtimeState, setRuntimeState] = useState<TopologyCanvasRuntimeState>({ kind: 'ready' });
      return renderContent({
        state: {
          ...baseState,
          evidence: { kind: 'ready', presentation },
          refreshFailure: { kind: 'unavailable' }
        },
        runtimeState,
        onRuntimeStateChange: state => setRuntimeState(state)
      });
    }
    render(<Harness />);
    expect(screen.getByText(i18n.t('topology.evidence.refreshFailure'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'runtime failure' }));
    expect(screen.getByText(i18n.t('topology.evidence.runtimeFailure'))).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});

function expectedTopologyState(kind: 'loading' | 'empty' | 'permission' | 'unavailable' | 'contract' | 'error') {
  if (kind === 'permission' || kind === 'unavailable' || kind === 'loading' || kind === 'empty') return kind;
  return 'error';
}

const presentation = buildTopologyPresentation(topologyGraph());
const emptyPresentation = buildTopologyPresentation({
  ...topologyGraph(),
  focusEntityId: null,
  sourceKinds: [],
  nodes: [],
  edges: [],
  edgePage: { pageIndex: 0, pageSize: 25, totalElements: 0, hasNext: false },
  impactTimeline: []
});

function renderLinkedView(patch: Partial<TopologyPageViewProps> = {}) {
  function Harness() {
    const [interaction, setInteraction] = useState(emptyTopologyInteraction());
    return renderContent({
      ...patch,
      interaction,
      actions: {
        ...(patch.actions ?? baseActions),
        drilldown: row => setInteraction(value => drilldownTopologyRow(value, row)),
        clearSelection: () => setInteraction(value => clearTopologySelection(value)),
        clearHover: () => setInteraction(value => clearTopologyHover(value)),
        hoverEdge: edgeId => setInteraction(value => hoverTopologyEdge(value, edgeId)),
        hoverNode: nodeId => setInteraction(value => hoverTopologyNode(value, nodeId)),
        selectEdge: edgeId => setInteraction(value => selectTopologyEdge(value, edgeId)),
        selectNode: nodeId => setInteraction(value => selectTopologyNode(value, nodeId))
      }
    });
  }
  return render(<Harness />);
}

function useCompactViewport() {
  return useViewport(true);
}

function useViewport(initialCompact: boolean) {
  const compactQuery = '(max-width: 1199px)';
  let compact = initialCompact;
  const listeners = new Map<string, Set<(event: MediaQueryListEvent) => void>>();
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => {
      const queryListeners = listeners.get(query) ?? new Set();
      listeners.set(query, queryListeners);
      return {
        get matches() {
          return query === compactQuery && compact;
        },
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn((_event: string, update: (event: MediaQueryListEvent) => void) => {
          queryListeners.add(update);
        }),
        removeEventListener: vi.fn((_event: string, update: (event: MediaQueryListEvent) => void) => {
          queryListeners.delete(update);
        }),
        dispatchEvent: vi.fn()
      };
    })
  );
  return {
    compactListenerCount: () => listeners.get(compactQuery)?.size ?? 0,
    resize(nextCompact: boolean) {
      compact = nextCompact;
      const event = { matches: compact, media: compactQuery } as MediaQueryListEvent;
      act(() => listeners.get(compactQuery)?.forEach(listener => listener(event)));
    }
  };
}

function renderView(patch: Partial<TopologyPageViewProps['state']>) {
  return render(renderContent({ state: { ...baseState, ...patch } }));
}

function renderContent(patch: Partial<TopologyPageViewProps> = {}) {
  return (
    <I18nextProvider i18n={i18n}>
      <TopologyPageView
        state={patch.state ?? baseState}
        actions={patch.actions ?? baseActions}
        interaction={patch.interaction ?? emptyTopologyInteraction()}
        {...(patch.runtimeState ? { runtimeState: patch.runtimeState } : {})}
        {...(patch.onRuntimeStateChange ? { onRuntimeStateChange: patch.onRuntimeStateChange } : {})}
        scale={patch.scale ?? 1}
        onFit={patch.onFit ?? (() => undefined)}
        onZoomIn={patch.onZoomIn ?? (() => undefined)}
        onZoomOut={patch.onZoomOut ?? (() => undefined)}
        onRefresh={patch.onRefresh ?? (() => undefined)}
      />
    </I18nextProvider>
  );
}

const baseState: TopologyPageViewProps['state'] = {
  query: { depth: 1, pageIndex: 0, pageSize: 25 },
  evidence: { kind: 'ready', presentation },
  refreshing: false
};
const baseActions: TopologyPageViewProps['actions'] = {
  changeScope: () => undefined,
  changePage: () => undefined,
  clearSelection: () => undefined,
  clearHover: () => undefined,
  configureTelemetry: () => undefined,
  discoverResources: () => undefined,
  drilldown: () => undefined,
  hoverEdge: () => undefined,
  hoverNode: () => undefined,
  openEntity: () => undefined,
  querySignals: () => undefined,
  refresh: () => undefined,
  selectEdge: () => undefined,
  selectNode: () => undefined
};

function topologyGraph(): TopologyGraph {
  const metrics = {
    requestRatePerSecond: null,
    requestCount: null,
    errorRate: null,
    errorCount: null,
    latencyP95Ms: null,
    latencyAvgMs: null
  };
  return {
    apiBacked: true,
    focusEntityId: 1,
    depth: 1,
    partial: false,
    partialReasons: [],
    edgePage: { pageIndex: 0, pageSize: 25, totalElements: 1, hasNext: false },
    sourceKinds: ['otel'],
    nodes: [
      {
        id: 'node-1',
        entityId: 1,
        entityName: 'checkout',
        entityType: 'service',
        namespace: 'store',
        environment: 'prod',
        health: 'healthy',
        focus: true,
        evidenceBadges: [],
        redMetrics: metrics
      }
    ],
    edges: [
      {
        id: 'edge-external',
        relationId: null,
        sourceNodeId: 'node-1',
        targetNodeId: null,
        sourceEntityId: 1,
        targetEntityId: null,
        targetRef: 'payments.example',
        sampleTraceId: null,
        sampleSpanId: null,
        firstSeen: null,
        lastSeen: null,
        relationType: 'calls',
        relationSource: 'otel',
        status: 'observed',
        score: null,
        evidenceBadges: [],
        redMetrics: metrics
      }
    ],
    impactTimeline: []
  };
}

function topologyRelationCursor() {
  return `00000000-0000-4000-8000-000000000001.d${'0'.repeat(64)}`;
}
