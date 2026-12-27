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

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MetricExecutedQuery } from './metric-result-toolbar';

const t = ((key: string) => key) as TFunction;
const expression = 'actual_cpu{workspace_id="default"}';

function openQuery() {
  fireEvent.click(screen.getByText('exploreMetric.responseQuery', { selector: 'summary' }));
}

describe('executed metric query copy', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the returned names for each combined source in the executed query', () => {
    const sources = [
      {
        refId: 'a',
        state: 'ready' as const,
        series: [],
        provenance: {
          datasource: 'greptime-sql',
          queryMode: 'semantic',
          equivalentMetrics: ['system.cpu.load_average.15m', 'system.load.15']
        }
      },
      {
        refId: 'b',
        state: 'ready' as const,
        series: [],
        provenance: { datasource: 'Greptime-promql', queryMode: 'promql' }
      }
    ];
    render(<MetricExecutedQuery query={expression} t={t} sources={sources} />);
    openQuery();
    expect(screen.getByRole('term')).toHaveTextContent('A');
    expect(screen.getByRole('definition')).toHaveTextContent('system.cpu.load_average.15m · system.load.15');
    expect(screen.getByLabelText('exploreMetric.responseQuery')).toHaveTextContent(expression);
  });

  it('shows applied reference revisions per row and copies the actual expression', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const sources = ['west', 'east'].map((name, index) => ({
      refId: index ? 'b' : 'a',
      state: 'ready' as const,
      series: [],
      provenance: { datasource: 'greptime', queryMode: 'promql', referenceTable: { name, revision: 'rev-' + name } }
    }));
    render(<MetricExecutedQuery query={expression} t={t} sources={sources} />);
    openQuery();
    expect(screen.getAllByRole('term').map(node => node.textContent)).toEqual([
      'A · explore.referenceTables.table',
      'B · explore.referenceTables.table'
    ]);
    expect(screen.getAllByRole('definition').map(node => node.textContent)).toEqual([
      'west · rev-west',
      'east · rev-east'
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.copyQuery' }));
    expect(await screen.findByText('exploreMetric.queryCopied')).toBeVisible();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expression);
  });

  it('replaces both source labels on a new result even if the expression is unchanged', () => {
    const source = {
      refId: 'a',
      state: 'ready' as const,
      series: [],
      provenance: {
        queryMode: 'semantic',
        datasource: 'greptime-sql',
        equivalentMetrics: ['first', 'second'],
        referenceTable: { name: 'west', revision: 'v1' }
      }
    };
    const view = render(<MetricExecutedQuery query={expression} t={t} sources={[source]} />);
    openQuery();
    expect(screen.getAllByRole('definition').map(node => node.textContent)).toEqual(['first · second', 'west · v1']);
    view.rerender(<MetricExecutedQuery query={expression} t={t} sources={[]} />);
    expect(screen.queryByRole('definition')).toBeNull();
    expect(screen.getByLabelText('exploreMetric.responseQuery')).toHaveTextContent(expression);
  });

  it('copies only the executed expression and expires the success announcement', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<MetricExecutedQuery query={expression} t={t} />);
    openQuery();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.copyQuery' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expression);
    expect(screen.getByRole('status')).toHaveTextContent('exploreMetric.queryCopied');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('reports clipboard failure without claiming success', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('Clipboard denied')) }
    });
    render(<MetricExecutedQuery query={expression} t={t} />);
    openQuery();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.copyQuery' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('status')).toHaveTextContent('exploreMetric.queryCopyFailed');
  });

  it.each(['replace', 'unmount'])('ignores late clipboard completion after %s', async change => {
    vi.useFakeTimers();
    let complete = () => {};
    const pending = new Promise<void>(resolve => {
      complete = resolve;
    });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => pending } });
    const view = render(<MetricExecutedQuery query={expression} t={t} />);
    openQuery();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.copyQuery' }));
    if (change === 'replace') view.rerender(<MetricExecutedQuery query="other_cpu" t={t} />);
    else view.unmount();
    // Ant tracks document clicks for the modal animation origin for 100 ms.
    // Let those timers expire while the clipboard promise is still pending.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      complete();
      await pending;
    });
    if (change === 'replace') expect(screen.getByRole('status')).toBeEmptyDOMElement();
    else expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
