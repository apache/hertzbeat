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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { formatShortLocalTime } from '@/shared/time';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { catalogReceipt } from '../model/catalog-receipt';
import type { DetectionResponse } from '../model/instrumentation-v2-contract';
import { InstrumentationDetectionPanel } from './instrumentation-detection-panel';

const start = Date.parse('2026-09-05T10:00:00Z');
const context = {
  sourceKind: 'quick_start' as const,
  recipeId: 'opentelemetry_telemetrygen',
  service: { name: 'checkout', namespace: 'commerce', environment: 'production' },
  intakeProfileId: 'server-default',
  startedAt: start,
  windowEndAt: start + 120_000
};
const jumpContext = {
  serviceName: 'checkout',
  intakeProfileId: 'server-default',
  startedAt: start,
  detectedAt: start + 60_000
};
const response: DetectionResponse = {
  schemaVersion: 2,
  detectedAt: start + 60_000,
  context,
  signals: {
    metrics: { status: 'received', lastReceivedAt: start + 30_000 },
    logs: { status: 'waiting', errorCode: 'signal_not_received' },
    traces: { status: 'unsupported', errorCode: 'signal_not_supported' }
  },
  polling: { decision: 'manual_retry', deadlineAt: start + 120_000 },
  queryJumpContext: jumpContext,
  queryJumps: [{ signal: 'metrics', enabled: true, context: jumpContext }]
};

describe('fixed-window signal observation', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it.each([
    ['notStarted', false, false],
    ['checking', true, false],
    ['unavailable', false, true]
  ] as const)('translates %s before a receipt is available', (message, detecting, error) => {
    render(
      <I18nextProvider i18n={i18n}>
        <InstrumentationDetectionPanel detecting={detecting} error={error} onRetry={vi.fn()} onNewCheck={vi.fn()} />
      </I18nextProvider>
    );
    const key = `instrumentation.detection.${message}`;
    expect(i18n.t(key)).not.toBe(key);
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t(key));
    expect(screen.queryByText(key)).not.toBeInTheDocument();
  });

  it('explains historical reception and gives retry and a fresh check distinct actions', () => {
    const onRetry = vi.fn(),
      onNewCheck = vi.fn();
    renderPanel(false, onRetry, onNewCheck);
    expect(screen.getByRole('status')).toHaveTextContent(i18n.t('instrumentation.v2.directory.group.quick_start'));
    expect(screen.getByText(i18n.t('instrumentation.detection.observationOnly'))).toBeVisible();
    expect(
      screen.getByText(
        i18n.t('instrumentation.detection.fixedWindow', {
          start: formatShortLocalTime(start, { date: true }),
          end: formatShortLocalTime(start + 120_000, { date: true })
        })
      )
    ).toBeVisible();
    const time = formatShortLocalTime(start + 30_000, { milliseconds: true });
    const formatted = screen.getByText(time);
    expect(formatted).toBeVisible();
    expect(formatted).toHaveAttribute('dateTime', new Date(start + 30_000).toISOString());
    expect(formatted).toHaveAccessibleName(i18n.t('instrumentation.detection.lastReceived', { time }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('instrumentation.action.retryDetection') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('instrumentation.action.newDetection') }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onNewCheck).toHaveBeenCalledOnce();
  });

  it.each([{ example: true }, { launch: 'sample' as const }])(
    'labels standalone application receipts and prevents catalog registration for %o',
    parameters => {
      const app: DetectionResponse = {
        ...response,
        context: {
          ...response.context,
          sourceKind: 'application',
          environment: 'vm',
          recipeId: 'example' in parameters ? 'java_spring_boot_zero_code' : 'cpp_sdk'
        }
      };
      render(
        <I18nextProvider i18n={i18n}>
          <InstrumentationDetectionPanel
            response={app}
            parameters={parameters}
            detecting={false}
            error={false}
            onRetry={vi.fn()}
            onNewCheck={vi.fn()}
          />
        </I18nextProvider>
      );
      expect(screen.getByRole('status')).toHaveTextContent(i18n.t('instrumentation.v2.directory.group.quick_start'));
      expect(screen.getByRole('link').getAttribute('href')).toMatch(/#onboarding-demo$/);
      expect(catalogReceipt(app, 'UTC', parameters)).toBeUndefined();
      expect(catalogReceipt(app, 'UTC', { launch: 'script' })).toBeDefined();
      const deployed = {
        ...app,
        context: { ...app.context, recipeId: 'go_go_generic_sdk', environment: 'kubernetes' }
      };
      expect(catalogReceipt(deployed, 'UTC', { launch: 'sample' })).toBeDefined();
    }
  );

  it('opens a received signal in a separate tab without losing the guide or widening an expired window', () => {
    renderPanel(false, vi.fn(), vi.fn(), {
      ...response,
      detectedAt: context.windowEndAt + 10_000,
      queryJumps: [
        { signal: 'metrics', enabled: true, context: { ...jumpContext, detectedAt: context.windowEndAt + 10000 } }
      ]
    });
    const open = screen.getByRole('link', { name: i18n.t('instrumentation.action.openExplore') });
    const target = new URL(open.getAttribute('href')!, 'https://example.test');
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(target.pathname).toBe('/explore');
    expect(target.hash).toBe('#onboarding-demo');
    expect(target.searchParams.get('end')).toBe(String(context.windowEndAt));
    expect(target.searchParams.get('query')).toBeNull();
    expect(screen.queryByRole('button', { name: i18n.t('instrumentation.action.openExplore') })).toBeNull();
    expect(screen.getByText(i18n.t('instrumentation.signal.traces'))).toBeVisible();
    expect(screen.getByText(i18n.t('instrumentation.detection.excluded'))).toBeVisible();
    expect(screen.getByText(i18n.t('instrumentation.signal.logs'))).toBeVisible();
    expect(open).toHaveAccessibleDescription(i18n.t('instrumentation.signal.metrics'));
  });

  it('only explains a historical receipt once a signal actually arrives', () => {
    renderPanel(true, vi.fn(), vi.fn(), {
      ...response,
      signals: { ...response.signals, metrics: { status: 'waiting', errorCode: 'signal_not_received' } },
      polling: { ...response.polling, decision: 'continue_polling' },
      queryJumps: []
    });
    expect(screen.queryByText(i18n.t('instrumentation.detection.observationOnly'))).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('status')).toHaveAttribute('data-received', '');
  });

  it('does not invite a new check while the current check is polling', () => {
    renderPanel(true, vi.fn(), vi.fn());
    expect(screen.getByRole('button', { name: i18n.t('instrumentation.action.newDetection') })).toBeDisabled();
  });

  it('distinguishes a collector outage from a storage outage', () => {
    renderPanel(false, vi.fn(), vi.fn(), {
      ...response,
      signals: { ...response.signals, logs: { status: 'unavailable', errorCode: 'collector_unavailable' } }
    });
    expect(screen.getByText(i18n.t('instrumentation.detection.error.collector_unavailable'))).toBeVisible();
    expect(screen.queryByText(i18n.t('instrumentation.detection.status.unavailable'))).toBeNull();
  });

  it('gives a Java logger check for missing application logs rather than file permissions', () => {
    renderPanel(true, vi.fn(), vi.fn(), {
      ...response,
      context: { ...context, recipeId: 'java_spring_boot_zero_code' }
    });
    expect(screen.getByText(i18n.t('instrumentation.help.signal.javaLogs'))).toBeVisible();
    expect(screen.queryByText(i18n.t('instrumentation.help.signal.logs'))).toBeNull();
  });

  it('reports no observed data after the fixed window ends without claiming the source stopped', () => {
    renderPanel(false, vi.fn(), vi.fn(), { ...response, detectedAt: context.windowEndAt });
    expect(screen.getByText(i18n.t('instrumentation.detection.windowComplete'))).toBeVisible();
    expect(screen.getByText(i18n.t('instrumentation.detection.notObserved'))).toBeVisible();
    expect(screen.getByText(i18n.t('instrumentation.detection.noneInWindow'))).toBeVisible();
    expect(screen.queryByText(i18n.t('instrumentation.detection.status.waiting'))).toBeNull();
  });
});

function renderPanel(detecting: boolean, onRetry: () => void, onNewCheck: () => void, evidence = response) {
  render(
    <I18nextProvider i18n={i18n}>
      <InstrumentationDetectionPanel
        response={evidence}
        detecting={detecting}
        error={false}
        onRetry={onRetry}
        onNewCheck={onNewCheck}
      />
    </I18nextProvider>
  );
}

describe('catalog receipt window', () => {
  it('requires a real signal inside the checked window and carries across the catalog scope', () => {
    const start = 1_800_000;
    const end = start + 120_000;
    const actual = {
      ...response,
      detectedAt: end + 50,
      context: {
        ...response.context,
        sourceKind: 'application' as const,
        recipeId: 'java_spring_boot_zero_code',
        service: { name: 'Pay', namespace: 'Shop', environment: 'staging' },
        startedAt: start,
        windowEndAt: end
      },
      signals: { ...response.signals, metrics: { status: 'received' as const, lastReceivedAt: end } }
    };
    const receipt = catalogReceipt(actual, 'Asia/Shanghai');
    expect(receipt?.scope).toEqual({
      serviceName: 'Pay',
      serviceNamespace: 'Shop',
      environment: 'staging',
      start,
      end
    });
    const browse = new URL(receipt!.directory, 'https://example.test');
    expect(browse.searchParams.get('start')).toBe(String(end - 1_800_000));
    expect(browse.searchParams.get('environment')).toBe('staging');
    expect(
      catalogReceipt(
        {
          ...actual,
          context: { ...actual.context, sourceKind: 'quick_start', recipeId: 'opentelemetry_telemetrygen' }
        },
        'UTC'
      )
    ).toBeUndefined();
    expect(catalogReceipt({ ...actual, detectedAt: start }, 'UTC')).toBeUndefined();
    expect(
      catalogReceipt(
        { ...actual, signals: { ...actual.signals, metrics: { status: 'received', lastReceivedAt: end + 1 } } },
        'UTC'
      )
    ).toBeUndefined();
  });
});
