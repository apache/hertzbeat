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

import { expect, type Page } from '@playwright/test';
import { installBackendContract } from './production-browser-support';

export type Histogram = { count: string; sum: string; buckets: [number, string, string, string][] };
export async function installMetricConsole(page: Page, paged = false, unit = 'm', samples?: [Histogram, Histogram]) {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  return routeMetricFrames(page, paged, unit, samples);
}

export function metricFixtureContext(
  params: URLSearchParams,
  start = Number(params.get('start')),
  end = Number(params.get('end'))
) {
  return {
    start,
    end,
    entityId: null,
    entityType: null,
    entityName: null,
    collectorId: null,
    instance: null,
    endpoint: null,
    operationName: null,
    serviceName: params.get('serviceName'),
    serviceNamespace: params.get('serviceNamespace'),
    environment: params.get('environment')
  };
}

export async function routeMetricInventory(page: Page, names: string[], declaredType?: string) {
  const metadata = declaredType
    ? {
        state: 'available',
        source: 'opentelemetry',
        quality: 'declared',
        originalName: null,
        declaredType,
        declaredUnit: 's',
        temporality: null,
        description: null,
        sampleRole: 'unknown',
        sampleUnit: null
      }
    : undefined;
  await page.route('**/api/metrics/layout/catalog/columns', route => route.fulfill({ json: { code: 0, data: null } }));
  await page.route('**/api/ingestion/otlp/metrics/inventory?*', route => {
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        code: 0,
        data: {
          context: metricFixtureContext(params),
          source: 'greptime-inventory',
          limit: 100,
          truncated: false,
          activityState: params.has('activity') ? 'ready' : null,
          items: names.map(metricName => ({ metricName, family: null, metadata }))
        }
      }
    });
  });
}

export function routeMetricLabels(page: Page, items = ['station']) {
  return page.route('**/api/ingestion/otlp/metrics/labels?*', route => {
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        code: 0,
        data: {
          context: metricFixtureContext(params),
          source: 'greptime-labels',
          state: 'ready',
          limit: 100,
          truncated: false,
          items
        }
      }
    });
  });
}

export async function routeMetricFrames(
  page: Page,
  paged: boolean,
  unit: string,
  samples?: [Histogram, Histogram],
  station?: string,
  sampleSemantics?: 'rate' | 'cumulative' | 'increase' | 'delta'
) {
  const start = 1_750_000_000_000;
  const end = start + 60_000;
  const metric = 'test_water_level';
  const meta = sampleSemantics ? { sampleSemantics } : null;
  await page.route('**/api/ingestion/otlp/metrics/console?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const seriesName = station ? (params.get('query') ?? metric) : metric;
    const combined = params.get('semantic_mode') === 'combined';
    const observations = params.get('temporalAggregation') === 'rollup_samples:raw';
    return route.fulfill({
      json: {
        code: 0,
        msg: null,
        data: {
          context: {
            ...metricFixtureContext(params, start, end),
            ...(combined && {
              semanticMode: 'combined',
              semanticMetric: metric,
              equivalentMetrics: [metric, 'test.water.level']
            })
          },
          query: seriesName,
          datasource: observations ? 'greptime-sql' : 'Greptime-promql',
          queryMode: observations ? 'observations' : combined ? 'semantic' : 'promql',
          results: {
            refId: 'otlp-metrics-console',
            status: 200,
            msg: null,
            frames: [
              {
                schema: {
                  fields: [
                    { name: '__ts__', type: 'time', unit: null },
                    { name: '__value__', type: samples ? 'histogram' : 'number', unit }
                  ],
                  labels: paged
                    ? {
                        __name__: metric,
                        service_name: 'checkout',
                        service_namespace: 'orders',
                        deployment_environment_name: 'production'
                      }
                    : { __name__: seriesName, station: station ?? 'harbor' },
                  meta
                },
                data: samples
                  ? [
                      [start, samples[0]],
                      [end, samples[1]]
                    ]
                  : paged
                    ? Array.from({ length: 101 }, (_, index) => [start + index * 600, '0.392107'])
                    : [
                        [start, '2.5'],
                        [end, '3.5']
                      ]
              }
            ]
          },
          stats: { totalSeries: 1, nonEmptySeries: 1, latestObservedAt: end },
          emptyStateReason: null,
          errorMessage: null
        }
      }
    });
  });
  return { start, end, metric };
}

export async function openMetric(page: Page, paged = false, unit = 'm', samples?: [Histogram, Histogram]) {
  const { start, end, metric } = await installMetricConsole(page, paged, unit, samples);
  const params = new URLSearchParams({
    signal: 'metrics',
    query: metric,
    groupBy: paged ? 'service_name' : 'station',
    start: String(start),
    end: String(end)
  });
  await page.goto('/explore?' + params.toString());
  const exploreChart = page.getByRole('img', { name: 'Metric trend' }).locator('canvas').first();
  await expect(exploreChart).toBeVisible({ timeout: 45000 });
  return exploreChart;
}

export async function observeMetricStrokes(page: Page) {
  await page.addInitScript(() => {
    const native = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'stroke')!
      .value as CanvasRenderingContext2D['stroke'];
    CanvasRenderingContext2D.prototype.stroke = function (this: CanvasRenderingContext2D, ...args: [] | [Path2D]) {
      if (this.lineWidth === 3 && this.getLineDash().length > 0 && typeof this.strokeStyle === 'string')
        this.canvas.dataset.dashedStroke = this.strokeStyle;
      Reflect.apply(native, this, args);
    };
  });
}
