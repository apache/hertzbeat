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

import type { AlertRecord } from './alert-model';
import { alertTelemetryHandoffs } from './alert-telemetry-handoff';

describe('alert telemetry handoff', () => {
  it('rejects missing, alias-only, or control-bearing service scope', () => {
    expect(alertTelemetryHandoffs(alert({ alertname: 'CPU' }))).toEqual([]);
    expect(alertTelemetryHandoffs(alert({ instance: 'checkout', job: 'payments' }))).toEqual([]);
    expect(alertTelemetryHandoffs(alert({ 'service.name': 'checkout\nprivate' }))).toEqual([]);
  });

  it('rejects present malformed canonical namespace or environment instead of broadening service scope', () => {
    const time = { activeAt: 1_784_250_060_000 };

    expect(alertTelemetryHandoffs(alert({ 'service.name': 'checkout', 'service.namespace': '   ' }, time))).toEqual([]);
    expect(
      alertTelemetryHandoffs(
        alert({ 'service.name': 'checkout', 'deployment.environment.name': 'prod\nprivate' }, time)
      )
    ).toEqual([]);
  });

  it('opens the measured Prometheus service, namespace and environment in each signal', () => {
    const labels = { service_name: 'checkout', service_namespace: 'shop', deployment_environment_name: 'production' };
    const paths = alertTelemetryHandoffs(alert(labels, { activeAt: 1_784_250_060_000 }));

    expect(paths).toHaveLength(3);
    for (const { path } of paths) {
      const query = new URL(path, 'https://example.test').searchParams;
      expect([query.get('serviceName'), query.get('serviceNamespace'), query.get('environment')]).toEqual([
        'checkout',
        'shop',
        'production'
      ]);
    }
  });

  it('withholds telemetry links when metric and OTLP scope labels disagree', () => {
    const labels = { 'service.name': 'checkout', 'service.namespace': 'shop', service_namespace: 'ops' };
    expect(alertTelemetryHandoffs(alert(labels, { activeAt: 1_784_250_060_000 }))).toEqual([]);
  });

  it('applies the investigation limits to the observed environment', () => {
    const time = { activeAt: 1_784_250_060_000 };
    const labels = { service_name: 'checkout', deployment_environment_name: 'a'.repeat(128) };
    expect(alertTelemetryHandoffs(alert(labels, time))).toHaveLength(3);
    expect(alertTelemetryHandoffs(alert({ ...labels, deployment_environment_name: 'a'.repeat(129) }, time))).toEqual(
      []
    );
  });

  it('uses only the standard OTLP service key when legacy aliases are also present', () => {
    const paths = alertTelemetryHandoffs(
      alert({ 'service.name': 'checkout', instance: 'checkout-1' }, { activeAt: 1_784_250_060_000 })
    );

    expect(paths[0]?.path).toContain('serviceName=checkout');
    expect(paths[0]?.path).not.toContain('checkout-1');
  });

  it('freezes a fixed window around activeAt and ignores different startAt and endAt values', () => {
    const paths = alertTelemetryHandoffs(
      alert(
        { 'service.name': 'checkout' },
        { startAt: 1_784_250_000_000, activeAt: 1_784_250_060_000, endAt: 1_784_250_120_000 }
      )
    );

    expect(paths[0]?.path).toContain('start=1784249160000&end=1784250960000');
    expect(paths[0]?.path).not.toContain('1784249100000');
    expect(paths[0]?.path).not.toContain('1784251020000');
  });

  it('falls back to startAt only when activeAt is absent', () => {
    const paths = alertTelemetryHandoffs(
      alert({ 'service.name': 'checkout' }, { startAt: 1_784_250_000_000, activeAt: null })
    );

    expect(paths[0]?.path).toContain('start=1784249100000&end=1784250900000');
  });

  it('suppresses the quick handoff when an exact persisted time scope is unavailable', () => {
    const paths = alertTelemetryHandoffs(
      alert({
        'service.name': ' checkout ',
        'service.namespace': 'commerce',
        'deployment.environment.name': 'prod'
      })
    );

    expect(paths).toEqual([]);
    expect(alertTelemetryHandoffs(alert({ 'service.name': 'checkout' }, { activeAt: 0 }))).toEqual([]);
  });
});

function alert(
  labels: Record<string, string>,
  times: Partial<Pick<AlertRecord, 'startAt' | 'activeAt' | 'endAt'>> = {}
): AlertRecord {
  return {
    id: 11,
    labels,
    annotations: null,
    content: null,
    status: 'firing',
    triggerTimes: null,
    startAt: times.startAt ?? null,
    activeAt: times.activeAt ?? null,
    endAt: times.endAt ?? null
  };
}
