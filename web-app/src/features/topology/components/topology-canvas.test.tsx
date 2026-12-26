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

import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { externalPresentation, interaction, presentation } from './topology-canvas-test-fixtures';

const runtime = vi.hoisted(() => {
  const instances: MockGraph[] = [];
  const renderResults: Array<Promise<void>> = [];
  let initialScale = 1;
  const Graph = vi.fn(function (options: unknown) {
    const graph = createMockGraph(options, renderResults.shift());
    instances.push(graph);
    return graph;
  });
  return {
    Graph,
    instances,
    renderResults,
    geometry: undefined as { width: number; height: number; graphWidth: number; graphHeight: number } | undefined,
    get initialScale() {
      return initialScale;
    },
    set initialScale(value: number) {
      initialScale = value;
    }
  };
});
vi.mock('@/platform/topology', () => ({
  CanvasEvent: { CLICK: 'canvas:click' },
  EdgeEvent: { CLICK: 'edge:click', POINTER_LEAVE: 'edge:pointerleave', POINTER_OVER: 'edge:pointerover' },
  Graph: runtime.Graph,
  GraphEvent: { AFTER_TRANSFORM: 'aftertransform' },
  NodeEvent: { CLICK: 'node:click', POINTER_LEAVE: 'node:pointerleave', POINTER_OVER: 'node:pointerover' }
}));
vi.mock('antd', () => ({
  theme: {
    useToken: () => ({
      token: {
        colorBgContainer: '#ffffff',
        colorBorder: '#d9d9d9',
        colorError: '#ff4d4f',
        colorInfo: '#1677ff',
        colorPrimary: '#1677ff',
        colorSuccess: '#52c41a',
        colorText: '#000000',
        colorTextDisabled: '#bfbfbf',
        colorTextQuaternary: '#8c8c8c',
        colorWarning: '#faad14'
      }
    })
  }
}));

import { TopologyCanvas, type TopologyCanvasHandle } from './topology-canvas';

const resize = vi.hoisted(() => ({ observers: [] as MockResizeObserver[] }));
const callMapPadding = () => [56, 12] as const;

describe('TopologyCanvas runtime lifecycle', () => {
  beforeEach(() => {
    runtime.instances.length = 0;
    runtime.renderResults.length = 0;
    runtime.Graph.mockClear();
    runtime.initialScale = 1;
    runtime.geometry = undefined;
    resize.observers.length = 0;
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    [274, 520],
    [284, 520],
    [663, 661],
    [673, 661]
  ])('fits the full call map between its overlays in a %i by %i canvas', async (width, height) => {
    runtime.geometry = { width, height, graphWidth: 1086, graphHeight: 1040 };
    const callbacks = eventCallbacks();
    const canvas = props(presentation('calls'), interaction(), callbacks);
    render(<TopologyCanvas {...canvas} getFitPadding={callMapPadding} />);
    const graph = await renderedGraph();
    const scale = graph.getZoom();
    expect(scale * 1086).toBeLessThanOrEqual(width - 24 + 0.001);
    expect(scale * 1040).toBeLessThanOrEqual(height - 112 + 0.001);
    expect(scale).toBeCloseTo(Math.min((width - 24) / 1086, (height - 112) / 1040), 6);
    expect(graph.getZoomRange()).toEqual([Math.min(scale, 0.35), 2]);
    expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(scale);
    expect(graph.fitView).toHaveBeenCalledOnce();
  });

  it('leaves the embedded canvas at its original zoom limit without a page gutter', async () => {
    runtime.geometry = { width: 274, height: 80, graphWidth: 1086, graphHeight: 1040 };
    const handle = createRef<TopologyCanvasHandle>();
    render(<TopologyCanvas ref={handle} {...props(presentation('panel'), interaction())} />);
    const graph = await renderedGraph();
    act(() => handle.current?.fit());
    await waitFor(() => expect(graph.fitView).toHaveBeenCalledTimes(2));
    expect(graph.setOptions).not.toHaveBeenCalled();
    expect(graph.options).toMatchObject({ behaviors: ['drag-canvas', 'zoom-canvas'], zoomRange: [0.35, 2] });
    expect(graph.getZoom()).toBe(0.35);
    expect(graph.getZoomRange()).toEqual([0.35, 2]);
  });

  it('skips a fit without usable space and keeps ordinary full-page limits when the space returns', async () => {
    runtime.geometry = { width: 274, height: 520, graphWidth: 120, graphHeight: 160 };
    const handle = createRef<TopologyCanvasHandle>();
    const canvas = props(presentation('small'), interaction());
    const padding = vi.fn().mockReturnValueOnce([260, 12]).mockReturnValue([56, 12]);
    render(<TopologyCanvas ref={handle} {...canvas} getFitPadding={padding} />);
    const graph = await renderedGraph();
    expect(graph.setZoomRange).not.toHaveBeenCalled();
    expect(graph.fitView).not.toHaveBeenCalled();
    act(() => handle.current?.fit());
    await waitFor(() => expect(graph.zoomTo).toHaveBeenCalledWith(1, false));
    expect(graph.getZoomRange()).toEqual([0.35, 2]);
    await graph.zoomTo(0.36);
    act(() => handle.current?.zoomOut());
    expect(graph.getZoom()).toBe(0.35);
  });

  it('keeps a very large graph readable on entry and permits an explicit overview', async () => {
    runtime.geometry = { width: 274, height: 520, graphWidth: 2500, graphHeight: 1040 };
    const handle = createRef<TopologyCanvasHandle>();
    const canvas = props(presentation('large'), interaction());
    render(<TopologyCanvas ref={handle} {...canvas} getFitPadding={callMapPadding} />);
    const graph = await renderedGraph();
    expect(graph.getZoom()).toBe(0.35);
    expect(graph.getZoomRange()).toEqual([0.35, 2]);
    act(() => handle.current?.fit());
    await waitFor(() => expect(graph.getZoom()).toBeCloseTo(0.1));
    expect(graph.getZoomRange()).toEqual([0.1, 2]);
    expect(graph.render).toHaveBeenCalledOnce();
  });

  it('retains a small fitted zoom and the panned view across controls, resize and graph replacement', async () => {
    runtime.geometry = { width: 274, height: 520, graphWidth: 1000, graphHeight: 1000 };
    const handle = createRef<TopologyCanvasHandle>();
    const callbacks = eventCallbacks();
    const map = (key: string) => {
      const canvas = props(presentation(key), interaction(), callbacks);
      return <TopologyCanvas ref={handle} {...canvas} getFitPadding={callMapPadding} />;
    };
    const view = render(map('calls'));
    const graph = await renderedGraph();
    expect(graph.getZoom()).toBe(0.25);
    act(() => handle.current?.zoomOut());
    expect(graph.getZoom()).toBe(0.25);
    act(() => handle.current?.zoomIn());
    expect(graph.getZoom()).toBeCloseTo(0.3);
    await graph.zoomTo(0.05);
    emit(graph, 'aftertransform');
    expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(0.25);
    await graph.zoomTo(0.28);
    emit(graph, 'aftertransform');
    expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(0.28);
    await graph.translateTo([21, -14]);
    const anchor = graph.getViewportByCanvas([30, 10]);
    act(() => resize.observers[0]?.notify(300, 520));
    view.rerender(map('calls'));
    expect(graph.fitView).toHaveBeenCalledOnce();
    expect(graph.getZoom()).toBe(0.28);
    view.rerender(map('changed'));
    await waitFor(() => expect(runtime.instances[1]?.translateTo).toHaveBeenCalledOnce());
    const next = runtime.instances[1]!;
    expect(next.fitView).not.toHaveBeenCalled();
    expect(next.getZoom()).toBe(0.28);
    expect(next.getZoomRange()).toEqual([0.25, 2]);
    expect(next.getViewportByCanvas([30, 10])).toEqual(anchor);
    act(() => handle.current?.zoomOut());
    expect(next.getZoom()).toBe(0.25);
  });

  it('restores manual zoom without transferring a reduced limit to a smaller graph', async () => {
    runtime.geometry = { width: 274, height: 520, graphWidth: 1000, graphHeight: 1000 };
    const map = (key: string) => (
      <TopologyCanvas {...props(presentation(key), interaction())} getFitPadding={callMapPadding} />
    );
    const view = render(map('wide'));
    const graph = await renderedGraph();
    expect(graph.getZoomRange()[0]).toBe(0.25);
    await graph.zoomTo(1.2);
    runtime.geometry = { ...runtime.geometry, graphWidth: 300, graphHeight: 300 };
    view.rerender(map('small'));
    await waitFor(() => expect(runtime.instances[1]?.translateTo).toHaveBeenCalledOnce());
    const next = runtime.instances[1]!;
    expect(next.getZoom()).toBe(1.2);
    expect(next.fitView).not.toHaveBeenCalled();
    expect(next.getZoomRange()).toEqual([0.35, 2]);
  });

  it('leaves a valid range in place when a requested overview fails', async () => {
    runtime.geometry = { width: 274, height: 520, graphWidth: 2500, graphHeight: 1040 };
    const handle = createRef<TopologyCanvasHandle>();
    const callbacks = eventCallbacks();
    const canvas = props(presentation('large'), interaction(), callbacks);
    render(<TopologyCanvas ref={handle} {...canvas} getFitPadding={callMapPadding} />);
    const graph = await renderedGraph();
    graph.fitView.mockRejectedValueOnce(new Error('fit failed'));
    act(() => handle.current?.fit());
    await waitFor(() => expect(callbacks.onRuntimeStateChange).toHaveBeenLastCalledWith({ kind: 'failure' }));
    expect(graph.getZoomRange()).toEqual([0.35, 2]);
    expect(graph.getZoom()).toBe(0.35);
    act(() => handle.current?.fit());
    await waitFor(() => expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(0.1));
  });

  it('updates data and interaction without rebuilding or fitting the stable structure', async () => {
    const view = render(<TopologyCanvas {...props(presentation('structure-a'), interaction())} />);
    const graph = await renderedGraph();
    expect(graph.fitView).toHaveBeenCalledOnce();

    view.rerender(
      <TopologyCanvas {...props(presentation('structure-a', 12), interaction({ kind: 'node', nodeId: 'node-a' }))} />
    );

    await waitFor(() => expect(graph.draw).toHaveBeenCalledTimes(2));
    expect(runtime.Graph).toHaveBeenCalledOnce();
    expect(graph.fitView).toHaveBeenCalledOnce();
    expect(graph.destroy).not.toHaveBeenCalled();
  });

  it('rebuilds structural data and restores the prior viewport without fitting again', async () => {
    const view = render(<TopologyCanvas {...props(presentation('structure-a'), interaction())} />);
    const first = await renderedGraph();
    first.getZoom.mockReturnValue(1.4);
    first.getPosition.mockReturnValue([22, 33]);

    view.rerender(<TopologyCanvas {...props(presentation('structure-b'), interaction())} />);

    await waitFor(() => expect(runtime.Graph).toHaveBeenCalledTimes(2));
    const second = runtime.instances[1];
    if (!second) throw new Error('The replacement graph was not created.');
    await waitFor(() => expect(second.translateTo).toHaveBeenCalledWith([22, 33], false));
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(second.zoomTo).toHaveBeenCalledWith(1.4, false);
    expect(second.fitView).not.toHaveBeenCalled();
  });

  it('keeps the active graph alive until its replacement is ready, then swaps and disposes exactly once', async () => {
    const replacementRender = deferred<void>();
    const firstCallbacks = eventCallbacks();
    const replacementCallbacks = eventCallbacks();
    const handle = createRef<TopologyCanvasHandle>();
    const view = render(
      <TopologyCanvas ref={handle} {...props(presentation('structure-a'), interaction(), firstCallbacks)} />
    );
    const first = await renderedGraph();
    first.getZoom.mockReturnValue(1.4);
    first.getPosition.mockReturnValue([22, 33]);
    first.setData.mockClear();
    runtime.renderResults.push(replacementRender.promise);

    view.rerender(
      <TopologyCanvas ref={handle} {...props(presentation('structure-b'), interaction(), replacementCallbacks)} />
    );

    await waitFor(() => expect(runtime.Graph).toHaveBeenCalledTimes(2));
    const second = runtime.instances[1];
    if (!second) throw new Error('The replacement graph was not created.');
    expect(second.render).toHaveBeenCalledOnce();
    expect(first.destroy).not.toHaveBeenCalled();
    expect(first.setData).not.toHaveBeenCalled();
    const [activeLayer, candidateLayer] = graphLayers(view.container);
    expect(activeLayer).toHaveStyle({ pointerEvents: 'auto', visibility: 'visible' });
    expect(candidateLayer).toHaveStyle({ pointerEvents: 'none', visibility: 'hidden' });
    expect(candidateLayer).toHaveAttribute('aria-hidden', 'true');
    emit(first, 'node:click', 'node-a');
    expect(firstCallbacks.onNodeSelect).toHaveBeenCalledWith('node-a');
    expect(replacementCallbacks.onNodeSelect).not.toHaveBeenCalled();
    emit(second, 'node:click', 'node-a');
    expect(replacementCallbacks.onNodeSelect).not.toHaveBeenCalled();
    firstCallbacks.onScaleChange.mockClear();
    replacementCallbacks.onScaleChange.mockClear();
    first.fitView.mockClear();
    act(() => handle.current?.fit());
    await waitFor(() => expect(firstCallbacks.onScaleChange).toHaveBeenCalledWith(1.4));
    expect(replacementCallbacks.onScaleChange).not.toHaveBeenCalled();
    firstCallbacks.onRuntimeStateChange.mockClear();
    replacementCallbacks.onRuntimeStateChange.mockClear();
    first.zoomTo.mockClear();
    act(() => handle.current?.zoomIn());
    await waitFor(() => expect(first.zoomTo).toHaveBeenCalledWith(1.68, false));
    expect(firstCallbacks.onRuntimeStateChange).toHaveBeenLastCalledWith({ kind: 'ready' });
    expect(replacementCallbacks.onRuntimeStateChange).not.toHaveBeenCalledWith({ kind: 'ready' });

    act(() => replacementRender.resolve());
    await waitFor(() => expect(first.destroy).toHaveBeenCalledOnce());
    expect(second.translateTo).toHaveBeenCalledWith([22, 33], false);
    expect(second.zoomTo).toHaveBeenCalledWith(1.4, false);
    expect(second.destroy).not.toHaveBeenCalled();
    expect(graphLayers(view.container)).toEqual([candidateLayer]);
    expect(candidateLayer).toHaveStyle({ pointerEvents: 'auto', visibility: 'visible' });
    expect(candidateLayer).not.toHaveAttribute('aria-hidden');
    emit(first, 'node:click', 'node-a');
    expect(firstCallbacks.onNodeSelect).toHaveBeenCalledOnce();
    emit(second, 'node:click', 'node-a');
    expect(replacementCallbacks.onNodeSelect).toHaveBeenCalledWith('node-a');

    view.unmount();
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(second.destroy).toHaveBeenCalledOnce();
  });

  it('keeps the active graph and viewport when replacement rendering fails and retires failed callbacks', async () => {
    const replacementRender = deferred<void>();
    const callbacks = eventCallbacks();
    const handle = createRef<TopologyCanvasHandle>();
    const view = render(
      <TopologyCanvas ref={handle} {...props(presentation('structure-a'), interaction(), callbacks)} />
    );
    const first = await renderedGraph();
    first.getZoom.mockReturnValue(1.4);
    first.getPosition.mockReturnValue([22, 33]);
    runtime.renderResults.push(replacementRender.promise);

    view.rerender(<TopologyCanvas ref={handle} {...props(presentation('structure-b'), interaction(), callbacks)} />);
    await waitFor(() => expect(runtime.Graph).toHaveBeenCalledTimes(2));
    const failed = runtime.instances[1];
    if (!failed) throw new Error('The failed replacement graph was not created.');
    const [activeLayer, failedLayer] = graphLayers(view.container);
    expect(activeLayer).toHaveStyle({ pointerEvents: 'auto', visibility: 'visible' });
    expect(failedLayer).toHaveStyle({ pointerEvents: 'none', visibility: 'hidden' });

    act(() => replacementRender.reject(new Error('private replacement failure')));
    await waitFor(() => expect(callbacks.onRuntimeStateChange).toHaveBeenLastCalledWith({ kind: 'failure' }));
    expect(first.destroy).not.toHaveBeenCalled();
    expect(first.getZoom()).toBe(1.4);
    expect(first.getPosition()).toEqual([22, 33]);
    expect(failed.off).toHaveBeenCalledOnce();
    expect(failed.destroy).toHaveBeenCalledOnce();
    expect(graphLayers(view.container)).toEqual([activeLayer]);

    callbacks.onNodeSelect.mockClear();
    emit(failed, 'node:click', 'node-a');
    expect(callbacks.onNodeSelect).not.toHaveBeenCalled();
    emit(first, 'node:click', 'node-a');
    expect(callbacks.onNodeSelect).toHaveBeenCalledWith('node-a');

    first.fitView.mockClear();
    act(() => handle.current?.fit());
    expect(first.fitView).toHaveBeenCalledOnce();

    view.unmount();
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(failed.destroy).toHaveBeenCalledOnce();
  });

  it('does not half-commit a candidate that fails during final initialization', async () => {
    const replacementRender = deferred<void>();
    const callbacks = eventCallbacks();
    const view = render(<TopologyCanvas {...props(presentation('structure-a'), interaction(), callbacks)} />);
    const first = await renderedGraph();
    runtime.renderResults.push(replacementRender.promise);

    view.rerender(<TopologyCanvas {...props(presentation('structure-b'), interaction(), callbacks)} />);
    await waitFor(() => expect(runtime.Graph).toHaveBeenCalledTimes(2));
    const failed = runtime.instances[1];
    if (!failed) throw new Error('The failed replacement graph was not created.');
    failed.getZoom.mockImplementation(() => {
      throw new Error('private initialized scale failure');
    });

    act(() => replacementRender.resolve());
    await waitFor(() => expect(callbacks.onRuntimeStateChange).toHaveBeenLastCalledWith({ kind: 'failure' }));
    expect(first.destroy).not.toHaveBeenCalled();
    expect(failed.destroy).toHaveBeenCalledOnce();
    expect(graphLayers(view.container)).toHaveLength(1);

    view.unmount();
    expect(first.destroy).toHaveBeenCalledOnce();
    expect(failed.destroy).toHaveBeenCalledOnce();
  });
});

describe('TopologyCanvas event and resource bridge', () => {
  beforeEach(() => {
    runtime.instances.length = 0;
    runtime.renderResults.length = 0;
    runtime.Graph.mockClear();
    runtime.initialScale = 1;
    runtime.geometry = undefined;
    resize.observers.length = 0;
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('bridges graph events, blank selection, resize, fit, and cleanup', async () => {
    const callbacks = eventCallbacks();
    const handle = createRef<TopologyCanvasHandle>();
    const view = render(
      <TopologyCanvas ref={handle} {...props(presentation('structure-a'), interaction(), callbacks)} />
    );
    const graph = await renderedGraph();

    emit(graph, 'node:click', 'node-a');
    emit(graph, 'edge:click', 'edge-a');
    emit(graph, 'node:pointerover', 'node-a');
    emit(graph, 'node:pointerleave', 'node-a');
    emit(graph, 'edge:pointerover', 'edge-a');
    emit(graph, 'edge:pointerleave', 'edge-a');
    emit(graph, 'canvas:click');
    expect(callbacks.onNodeSelect).toHaveBeenCalledWith('node-a');
    expect(callbacks.onEdgeSelect).toHaveBeenCalledWith('edge-a');
    expect(callbacks.onNodeHover).toHaveBeenLastCalledWith(null);
    expect(callbacks.onEdgeHover).toHaveBeenLastCalledWith(null);
    expect(callbacks.onClearSelection).toHaveBeenCalledOnce();

    act(() => resize.observers[0]?.notify(640, 360));
    expect(graph.setSize).toHaveBeenCalledWith(640, 360);
    graph.getZoom.mockClear();
    act(() => handle.current?.fit());
    expect(graph.fitView).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(graph.getZoom).toHaveBeenCalled());
    graph.getZoom.mockReturnValue(0.8);
    emit(graph, 'aftertransform');
    expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(0.8);

    view.unmount();
    expect(resize.observers[0]?.disconnect).toHaveBeenCalledOnce();
    expect(graph.off).toHaveBeenCalledOnce();
    expect(graph.destroy).toHaveBeenCalledOnce();
  });

  it('exposes clamped zoom operations and publishes the exact scale after every graph transform', async () => {
    const callbacks = eventCallbacks();
    const handle = createRef<TopologyCanvasHandle>();
    render(<TopologyCanvas ref={handle} {...props(presentation('structure-a'), interaction(), callbacks)} />);
    const graph = await renderedGraph();

    graph.getZoom.mockReturnValue(1.4);
    emit(graph, 'aftertransform');
    expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(1.4);

    graph.getZoom.mockReturnValue(1.95);
    act(() => handle.current?.zoomIn());
    await waitFor(() => expect(graph.zoomTo).toHaveBeenLastCalledWith(2, false));

    graph.getZoom.mockReturnValue(0.36);
    act(() => handle.current?.zoomOut());
    await waitFor(() => expect(graph.zoomTo).toHaveBeenLastCalledWith(0.35, false));

    graph.zoomTo.mockRejectedValueOnce(new Error('private zoom failure'));
    act(() => handle.current?.zoomIn());
    await waitFor(() => expect(callbacks.onRuntimeStateChange).toHaveBeenLastCalledWith({ kind: 'failure' }));
  });

  it('caps initial and manual fit at 100% while explicit zoom still reaches 200%', async () => {
    runtime.initialScale = 2;
    const callbacks = eventCallbacks();
    const handle = createRef<TopologyCanvasHandle>();
    render(<TopologyCanvas ref={handle} {...props(presentation('structure-a'), interaction(), callbacks)} />);
    const graph = await renderedGraph();

    await waitFor(() => expect(graph.zoomTo).toHaveBeenCalledWith(1, false));
    expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(1);

    graph.getZoom.mockReturnValue(2);
    act(() => handle.current?.fit());
    await waitFor(() => expect(graph.zoomTo).toHaveBeenLastCalledWith(1, false));

    graph.getZoom.mockReturnValue(1.95);
    act(() => handle.current?.zoomIn());
    await waitFor(() => expect(graph.zoomTo).toHaveBeenLastCalledWith(2, false));
  });

  it('publishes scale only after overlapping manual fits have both settled', async () => {
    const firstFit = deferred<void>();
    const secondFit = deferred<void>();
    const callbacks = eventCallbacks();
    const handle = createRef<TopologyCanvasHandle>();
    render(<TopologyCanvas ref={handle} {...props(presentation('structure-a'), interaction(), callbacks)} />);
    const graph = await renderedGraph();
    await waitFor(() => expect(callbacks.onRuntimeStateChange).toHaveBeenLastCalledWith({ kind: 'ready' }));
    graph.fitView.mockClear();
    graph.getZoom.mockClear();
    callbacks.onScaleChange.mockClear();
    graph.fitView.mockImplementationOnce(() => firstFit.promise).mockImplementationOnce(() => secondFit.promise);

    act(() => {
      handle.current?.fit();
      handle.current?.fit();
    });
    emit(graph, 'aftertransform');
    expect(callbacks.onScaleChange).not.toHaveBeenCalled();

    act(() => firstFit.resolve());
    await waitFor(() => expect(graph.getZoom).toHaveBeenCalledOnce());
    emit(graph, 'aftertransform');
    expect(callbacks.onScaleChange).not.toHaveBeenCalled();

    act(() => secondFit.resolve());
    await waitFor(() => expect(callbacks.onScaleChange).toHaveBeenLastCalledWith(1));
  });

  it('maps synthetic external-target events to their edge without faking a node selection', async () => {
    const callbacks = eventCallbacks();
    render(<TopologyCanvas {...props(externalPresentation(), interaction(), callbacks)} />);
    const graph = await renderedGraph();
    const options = graph.options as {
      data?: { nodes?: Array<{ id?: string; data?: { externalTarget?: boolean } }> };
    };
    const externalId = options.data?.nodes?.find(node => node.data?.externalTarget)?.id;
    if (!externalId) throw new Error('The external target was not rendered.');

    emit(graph, 'node:click', externalId);
    emit(graph, 'node:pointerover', externalId);
    emit(graph, 'node:pointerleave', externalId);
    expect(callbacks.onEdgeSelect).toHaveBeenCalledWith('edge-external');
    expect(callbacks.onEdgeHover).toHaveBeenNthCalledWith(1, 'edge-external');
    expect(callbacks.onEdgeHover).toHaveBeenLastCalledWith(null);
    expect(callbacks.onNodeSelect).not.toHaveBeenCalled();
    expect(callbacks.onNodeHover).not.toHaveBeenCalled();

    emit(graph, 'node:click', 'node-a');
    emit(graph, 'node:pointerover', 'node-a');
    emit(graph, 'node:pointerleave', 'node-a');
    expect(callbacks.onNodeSelect).toHaveBeenCalledWith('node-a');
    expect(callbacks.onNodeHover).toHaveBeenNthCalledWith(1, 'node-a');
    expect(callbacks.onNodeHover).toHaveBeenLastCalledWith(null);
  });
});

type EventHandler = (event: { target?: { id?: string } }) => void;
type MockGraph = ReturnType<typeof createMockGraph>;

function createMockGraph(options: unknown, renderResult: Promise<void> | undefined) {
  const handlers = new Map<string, EventHandler>();
  let scale = runtime.initialScale;
  let range: [number, number] = [0.35, 2];
  let padding: [number, number] = [0, 0];
  const { width, height, graphWidth, graphHeight } = runtime.geometry ?? {
    width: 0,
    height: 0,
    graphWidth: 0,
    graphHeight: 0
  };
  const center = [width / 2, height / 2] as const;
  let pan: [number, number] = [0, 0];
  const clamp = (value: number) => Math.max(range[0], Math.min(value, range[1]));
  return {
    options,
    handlers,
    destroy: vi.fn(),
    draw: vi.fn().mockResolvedValue(undefined),
    fitView: vi.fn(() => {
      if (runtime.geometry) {
        scale = clamp(Math.min((width - padding[1] * 2) / graphWidth, (height - padding[0] * 2) / graphHeight));
      }
      return Promise.resolve();
    }),
    getSize: () => [width, height],
    getCanvas: () => ({ getBounds: () => ({ min: [0, 0], max: [graphWidth, graphHeight] }) }),
    getCanvasCenter: () => center,
    getViewportByCanvas: ([x, y]: [number, number]) => [
      center[0] + (x - center[0]) * scale + pan[0],
      center[1] + (y - center[1]) * scale + pan[1]
    ],
    getZoomRange: () => range,
    setZoomRange: vi.fn((value: [number, number]) => {
      range = value;
    }),
    setOptions: vi.fn((value: { padding: [number, number] }) => {
      padding = value.padding;
    }),
    getPosition: vi.fn(() => [0, 0]),
    getZoom: vi.fn(() => scale),
    off: vi.fn(() => handlers.clear()),
    on: vi.fn((event: string, handler: EventHandler) => handlers.set(event, handler)),
    render: vi.fn(() => renderResult ?? Promise.resolve()),
    setData: vi.fn(),
    setEdge: vi.fn(),
    setNode: vi.fn(),
    setSize: vi.fn(),
    translateTo: vi.fn((position: [number, number]) => {
      pan = position;
      return Promise.resolve();
    }),
    zoomTo: vi.fn((nextScale: number) => {
      scale = clamp(nextScale);
      return Promise.resolve();
    })
  };
}

class MockResizeObserver {
  disconnect = vi.fn();
  constructor(private readonly callback: ResizeObserverCallback) {
    resize.observers.push(this);
  }
  observe = vi.fn();
  unobserve = vi.fn();
  notify(width: number, height: number) {
    this.callback([{ contentRect: { width, height } } as ResizeObserverEntry], this);
  }
}

async function renderedGraph() {
  await waitFor(() => expect(runtime.instances[0]?.render).toHaveBeenCalledOnce());
  const graph = runtime.instances[0];
  if (!graph) throw new Error('The graph was not created.');
  return graph;
}

function emit(graph: MockGraph, event: string, id?: string) {
  act(() => graph.handlers.get(event)?.(id ? { target: { id } } : {}));
}

function graphLayers(container: HTMLElement) {
  return Array.from(container.firstElementChild?.children ?? []);
}

function eventCallbacks() {
  return {
    onClearSelection: vi.fn(),
    onEdgeHover: vi.fn(),
    onEdgeSelect: vi.fn(),
    onNodeHover: vi.fn(),
    onNodeSelect: vi.fn(),
    onScaleChange: vi.fn(),
    onRuntimeStateChange: vi.fn()
  };
}

function props(
  value: ReturnType<typeof presentation>,
  current: ReturnType<typeof interaction>,
  callbacks = eventCallbacks()
) {
  return { presentation: value, interaction: current, ...callbacks };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, reject, resolve };
}
