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

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { i18n, initializeI18n } from '@/core/i18n/i18n';
import { FlowgramPlanCanvas } from './flowgram-plan-canvas';
import { InspectionCanvasTools } from './inspection-canvas-tools';

const viewport = vi.hoisted(() => ({ zoom: 0.85, zoomin: vi.fn(), zoomout: vi.fn() }));

vi.mock('@flowgram.ai/free-layout-editor', async () => {
  const { useQueryClient } = await import('@tanstack/react-query');
  return {
    usePlaygroundTools: () => viewport,
    FreeLayoutEditor: () => {
      const client = useQueryClient();
      return <div>{client.getQueryData(['canvas-context-proof'])}</div>;
    }
  };
});

it('zooms in and out from the labelled controls beside the current scale', async () => {
  await initializeI18n();
  const view = render(
    <I18nextProvider i18n={i18n}>
      <InspectionCanvasTools readonly />
    </I18nextProvider>
  );
  const toolbar = within(screen.getByRole('toolbar', { name: i18n.t('inspection.canvasTools') }));
  const zoomOut = toolbar.getByRole('button', { name: i18n.t('inspection.zoomOut') });
  const zoomIn = toolbar.getByRole('button', { name: i18n.t('inspection.zoomIn') });
  expect(zoomOut).toHaveAttribute('data-hb-action', 'toolbar');
  expect(zoomIn).toHaveAttribute('data-hb-action', 'toolbar');
  expect(within(zoomOut).getByRole('img', { name: 'minus' })).toBeVisible();
  expect(within(zoomIn).getByRole('img', { name: 'plus' })).toBeVisible();
  expect(toolbar.getByRole('status')).toHaveTextContent('85%');
  fireEvent.click(zoomOut);
  fireEvent.click(zoomIn);
  expect(viewport.zoomout).toHaveBeenCalledOnce();
  expect(viewport.zoomin).toHaveBeenCalledOnce();
  view.unmount();
});

describe('FlowGram isolated root context', () => {
  it('shares the application query client across StrictMode remounts', async () => {
    const client = new QueryClient();
    client.setQueryData(['canvas-context-proof'], 'shared-query-client');
    const view = render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <FlowgramPlanCanvas
            workflow={{ nodes: [], edges: [] }}
            onChange={() => undefined}
            snapshotRef={{ current: undefined }}
          />
        </QueryClientProvider>
      </StrictMode>
    );
    expect(await screen.findByText('shared-query-client')).toBeInTheDocument();
    await act(async () => {
      view.unmount();
      await Promise.resolve();
    });
    client.clear();
  });
});
