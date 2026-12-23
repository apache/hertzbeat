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

import type { Locator, Page } from '@playwright/test';
import { capture, evidence, expect, origin, responseData, test } from './browser';
import { localPort } from './sandbox';
import { sha256, selectedProfile, type DetectionResponse, type Scope, type Session, type Signal } from './wizard';

type Window = { start: number; end: number };
type CheckExplore = (view: Page, range: Window) => Promise<void>;
type SQL = { output?: { records?: { schema: { column_schemas: { name: string }[] }; rows: unknown[][] } }[] };
type Row = Record<string, unknown>;
export type Sample = {
  signal: Signal;
  metric?: string;
  value?: number;
  marker?: string;
  traceId?: string;
  spanId?: string;
  detail?: boolean;
  exclude?: string;
  last?: boolean;
};

function quote(value: string) {
  if (!/^[a-zA-Z0-9/:._-]{1,255}$/.test(value)) throw new Error('Unsafe test identifier');
  return "'" + value + "'";
}
function stamp(ms: number) {
  if (!Number.isSafeInteger(ms)) throw new Error('Invalid timestamp');
  return "'" + new Date(ms).toISOString().replace('T', ' ').slice(0, -1) + "'";
}
export function windowOf(report: DetectionResponse): Window {
  const start = report.context.startedAt,
    end = Math.min(report.context.windowEndAt, report.detectedAt);
  expect(end - start).toBeGreaterThanOrEqual(0);
  expect(end - start).toBeLessThanOrEqual(120_000);
  return { start, end };
}

function select(service: Scope, range: Window, sample: Sample) {
  const { name, namespace, environment, serviceInstanceId: instance } = service;
  if (sample.signal === 'metrics') {
    const table = sample.metric ?? 'greptime_physical_table';
    if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,240}$/.test(table)) throw new Error('Invalid test metric');
    return `SELECT greptime_timestamp,greptime_value,service_name,service_namespace,deployment_environment_name,service_instance_id,hertzbeat_workspace_id
FROM "${table}" WHERE service_name=${quote(name)} AND service_namespace=${quote(namespace)}
AND deployment_environment_name=${quote(environment)} AND service_instance_id=${quote(instance)}
AND hertzbeat_workspace_id='default' AND greptime_timestamp BETWEEN ${stamp(range.start)} AND ${stamp(range.end)}
ORDER BY greptime_timestamp DESC LIMIT 200`;
  }
  const columns =
    sample.signal === 'logs'
      ? 'body,severity_text,log_attributes'
      : 'span_name,parent_span_id,duration_nano,span_attributes';
  return `SELECT timestamp,trace_id,span_id,service_name,resource_attributes,${columns}
FROM hertzbeat_otlp_${sample.signal} WHERE service_name=${quote(name)}
AND timestamp>=${stamp(range.start)} AND timestamp<${stamp(range.end + 1)}
AND json_get_string(resource_attributes,'$["service.namespace"]')=${quote(namespace)}
AND json_get_string(resource_attributes,'$["deployment.environment.name"]')=${quote(environment)}
AND json_get_string(resource_attributes,'$["service.instance.id"]')=${quote(instance)}
ORDER BY timestamp DESC LIMIT 200`;
}

export async function query(service: Scope, range: Window, sample: Sample) {
  const sql = select(service, range, sample);
  return executeRead(sql);
}

export function scrapeSeries(service: Scope) {
  return executeRead(`SELECT p.greptime_timestamp,p.greptime_value,t.table_name FROM greptime_physical_table p
  JOIN information_schema.tables t ON p.__table_id=t.table_id
  WHERE t.table_schema=current_schema() AND p.service_name=${quote(service.name)}
    AND p.service_namespace=${quote(service.namespace)} AND p.deployment_environment_name=${quote(service.environment)}
    AND p.service_instance_id=${quote(service.serviceInstanceId)} AND p.hertzbeat_workspace_id='default'
  ORDER BY greptime_timestamp DESC LIMIT 80`);
}

async function executeRead(sql: string) {
  const response = await fetch(`http://127.0.0.1:${localPort('SQL')}/v1/sql?db=public`, {
    method: 'POST',
    redirect: 'error',
    body: new URLSearchParams({ sql }),
    signal: AbortSignal.timeout(10000)
  });
  // Keep nanosecond timestamps and large identifiers lossless in the independent SQL record.
  const body = JSON.parse(await response.text(), (_key, value: unknown, context?: { source: string }) =>
    typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
      ? (context?.source ?? String(value))
      : value
  ) as SQL;
  const data = body.output?.[0]?.records;
  if (!response.ok || !data) throw new Error('GreptimeDB SELECT failed');
  const columns = data.schema.column_schemas.map(c => c.name);
  const rows = data.rows.map(row => Object.fromEntries(columns.map((c, i) => [c, row[i]])));
  return { sql, rows };
}

function verifyRow(row: Row, service: Scope, range: Window) {
  expect(row.service_name).toBe(service.name);
  const ms =
    row.timestamp !== undefined ? Number(BigInt(row.timestamp as string) / 1_000_000n) : Number(row.greptime_timestamp);
  expect(ms).toBeGreaterThanOrEqual(range.start);
  expect(ms).toBeLessThanOrEqual(range.end);
  if (row.resource_attributes !== undefined) {
    const attrs: unknown =
      typeof row.resource_attributes === 'string' ? JSON.parse(row.resource_attributes) : row.resource_attributes;
    expect(attrs).toMatchObject({
      'service.namespace': service.namespace,
      'service.instance.id': service.serviceInstanceId,
      'deployment.environment.name': service.environment,
      'hertzbeat.workspace_id': 'default'
    });
  } else {
    expect(row).toMatchObject({
      service_namespace: service.namespace,
      service_instance_id: service.serviceInstanceId,
      deployment_environment_name: service.environment,
      hertzbeat_workspace_id: 'default'
    });
  }
  return ms;
}

export async function read(session: Session, id: string, d: DetectionResponse, sample: Sample, empty = false) {
  const range = windowOf(d);
  const { service } = session;
  const { sql, rows } = await query(service, range, sample);
  const times = rows.map(row => verifyRow(row, service, range));
  const latest = d.signals[sample.signal].lastReceivedAt;
  evidence(id + '-' + sample.signal + '-sql', { service, range, latest, sql, rows, sample, empty });
  if (empty) {
    expect(rows).toEqual([]);
    return rows;
  }
  expect(rows.length).toBeGreaterThan(0);
  if (sample.last !== false) expect(times).toContain(latest);
  if (sample.value !== undefined) expect(rows.map(r => r.greptime_value)).toContain(sample.value);
  const matching = rows.filter(
    row =>
      !sample.marker ||
      String(row.body ?? row.span_name).includes(sample.marker) ||
      (sample.detail && JSON.stringify(row.span_attributes ?? {}).includes(sample.marker))
  );
  expect(matching.length).toBeGreaterThan(0);
  if (sample.traceId) expect(matching.map(row => row.trace_id)).toContain(sample.traceId);
  if (sample.spanId)
    expect(matching).toContainEqual(expect.objectContaining({ trace_id: sample.traceId, span_id: sample.spanId }));
  if (sample.exclude) expect(JSON.stringify(rows)).not.toContain(sample.exclude);
  return rows;
}

function assertScope(url: URL, s: Scope, range: Window) {
  for (const [k, v] of Object.entries({
    ...range,
    serviceName: s.name,
    serviceNamespace: s.namespace,
    environment: s.environment,
    instance: s.serviceInstanceId
  }))
    expect(url.searchParams.get(k), k).toBe(String(v));
}

const visible = async (page: Page) => (await page.locator('body').innerText()).replaceAll('\u200b', '');

// The en-US samples table keeps the raw value in the tooltip and accessible name.
// The visible number has six significant digits, including for scientific notation.
export async function checkMetricCell(cell: Locator, value: number, unit?: string) {
  expect(Number.isFinite(value)).toBe(true);
  const amount = cell.locator('span[title]');
  const size = Math.abs(value);
  const visible = new Intl.NumberFormat('en-US', {
    maximumSignificantDigits: 6,
    useGrouping: false,
    notation: size >= 1e6 || (size > 0 && size < 0.001) ? 'scientific' : 'standard'
  }).format(value);
  await expect(amount).toHaveAttribute('title', String(value));
  await expect(amount).toHaveAttribute('aria-label', String(value));
  await expect(amount).toHaveText(visible);
  if (unit !== undefined) await expect(cell).toHaveText(visible + ' ' + unit);
  return { raw: await amount.getAttribute('title'), text: await cell.innerText() };
}

export async function checkMetricSamples(
  view: Page,
  sample: Pick<Sample, 'metric' | 'value'>,
  entry: 'direct' | 'catalog'
) {
  expect(sample.metric).toBeTruthy();
  const tableTab = view.getByRole('tab', { name: 'Data', exact: true });
  await tableTab.click();
  await expect(tableTab).toHaveAttribute('aria-selected', 'true');
  const references = view.getByRole('region', { name: 'Series labels', exact: true });
  // Only the catalog selection builds a query plan. The direct receipt has no query reference.
  const name = entry === 'catalog' ? 'a · ' + sample.metric : sample.metric;
  const metricLabel = (id: string) => references.getByText(id + ' ' + name, { exact: true });
  await expect(metricLabel('#1')).toBeVisible();
  if (sample.value !== undefined) {
    const table = view.getByRole('table', { name: 'Samples', exact: true });
    const amount = view.locator(`td:nth-child(3) span[title="${sample.value}"]`);
    const row = table.locator('tbody tr').filter({ has: amount }).first();
    const series = row.locator('td').nth(1);
    if (sample.metric === 'system_memory_usage_bytes') {
      await expect(series).toHaveText(/^#[1-9]\d*$/);
      await expect(metricLabel(await series.innerText())).toBeVisible();
    } else await expect(series).toHaveText('#1');
    await checkMetricCell(row.getByRole('cell').nth(2), sample.value);
  }
}

async function checkDisplay(view: Page, sample: Sample, range: Window, href: URL) {
  if (sample.signal === 'metrics') {
    await checkMetricSamples(view, sample, href.searchParams.has('query') ? 'direct' : 'catalog');
    return;
  }
  if (sample.detail && sample.traceId) {
    const link = view.locator('a[href*="traceId=' + sample.traceId + '"]').first();
    const [r] = await Promise.all([
      view.waitForResponse(r => new URL(r.url()).pathname === '/api/traces/' + sample.traceId),
      link.click()
    ]);
    const actual = new URL(r.url());
    expect(actual.searchParams.get('start')).toBe(String(range.start));
    expect(actual.searchParams.get('end')).toBe(String(range.end));
    expect(JSON.stringify(await responseData(r))).toContain(sample.marker);
    await expect.poll(() => visible(view)).toContain(sample.traceId);
    if (sample.spanId) {
      expect(sample.spanId).toMatch(/^[a-f0-9]{16}$/);
      const span = view.locator('[data-trace-waterfall] [data-span-trigger="' + sample.spanId + '"][aria-pressed]');
      await expect(span).toBeVisible();
      if ((await span.getAttribute('aria-pressed')) !== 'true') await span.click();
      await expect(span).toHaveAttribute('aria-pressed', 'true');
      await expect(view.locator('[data-investigation-inspector-slot]')).toContainText(sample.marker!);
    }
  }
  if (sample.marker) await expect.poll(() => visible(view)).toContain(sample.marker);
  if (sample.exclude) expect(await visible(view)).not.toContain(sample.exclude);
}

async function selectMetric(view: Page, id: string, href: URL, name: string, source: string) {
  const selected = href.searchParams.get('query');
  if (source === 'hertzbeat_host_metrics') expect(selected).toBeNull();
  if (selected !== null) {
    expect(selected).toBe(name);
    return;
  }
  await selectCatalogMetric(view, name, id);
  await view.getByRole('button', { name: 'Query', exact: true }).click();
}

export async function selectCatalogMetric(view: Page, name: string, id?: string) {
  const catalog = view.locator('[data-metric-catalog]');
  const target = catalog.getByRole('list').getByRole('button', { name, exact: true });
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  if (id) await capture(view, id + '-metrics-catalog');
  await target.click();
  await expect(target).toHaveAttribute('aria-pressed', 'true');
}

async function openedHandoff(view: Page, session: Session, id: string, d: DetectionResponse, sample: Sample) {
  const { service } = session;
  // Use the popup's original document navigation, before any client-side history changes.
  const href = new URL(await view.evaluate(() => performance.getEntriesByType('navigation')[0].name));
  expect(href.origin).toBe(origin());
  expect(href.pathname).toBe('/explore');
  expect(href.searchParams.get('signal')).toBe(sample.signal);
  expect(href.searchParams.get('intakeProfileId')).toBe(selectedProfile(session.selection));
  if (session.token) expect(href.toString().includes(session.token)).toBe(false);
  const selected = session.reports.findLast(
    r =>
      r.context.startedAt === d.context.startedAt &&
      Math.min(r.context.windowEndAt, r.detectedAt) === Number(href.searchParams.get('end'))
  );
  expect(selected?.signals[sample.signal].status).toBe('received');
  expect(selected?.context).toEqual(d.context);
  const range = windowOf(selected!);
  assertScope(href, service, range);
  if (selected && selected !== d) {
    const { detectedAt, context, signals, polling } = selected;
    evidence(id + '-refreshed-' + sample.signal + '-receipt', { detectedAt, context, signals, polling });
    await read(session, id + '-refreshed', selected, sample);
  }
  return { href, range };
}

async function handoffOrigin(page: Page, shown: string) {
  const demo = (await page.locator('[data-received]').innerText()).includes('Demo data');
  const target = new URL(shown, origin());
  expect(target.hash).toBe(demo ? '#onboarding-demo' : '');
  return { demo, target };
}

async function checkDemoOrigin(view: Page, demo: boolean) {
  const originLabel = view.getByText('From onboarding demo', { exact: true });
  if (demo) await expect(originLabel).toBeVisible();
  else await expect(originLabel).toHaveCount(0);
}

async function explore(session: Session, id: string, d: DetectionResponse, sample: Sample, check?: CheckExplore) {
  const { page, service } = session;
  const link = page.locator('a[href^="/explore?signal=' + sample.signal + '&"]').first();
  const shown = (await link.getAttribute('href'))!;
  const { demo, target } = await handoffOrigin(page, shown);
  const beforeClickEnd = Number(target.searchParams.get('end'));
  // Force a real poll between looking up a partial trace link and activating it.
  const polling = d.polling.decision === 'continue_polling' && sample.signal === 'traces';
  if (polling) await expect(link).not.toHaveAttribute('href', shown);
  const metrics = sample.signal === 'metrics';
  const path = metrics ? '/api/ingestion/otlp/metrics/console' : '/api/' + sample.signal + '/list';
  const pending = page.context().waitForEvent('response', {
    predicate: r => {
      const u = new URL(r.url());
      return u.pathname === path && (!metrics || u.searchParams.get('query') === sample.metric);
    },
    timeout: 24_000
  });
  void pending.catch(() => undefined);
  const [view] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  try {
    await view.waitForLoadState('domcontentloaded');
    expect(await view.evaluate(() => window.opener === null)).toBe(true);
    const { href, range } = await openedHandoff(view, session, id, d, sample);
    expect(beforeClickEnd).toBeGreaterThanOrEqual(windowOf(d).end);
    if (polling) expect(range.end).toBeGreaterThan(beforeClickEnd);
    else expect(range.end).toBeGreaterThanOrEqual(beforeClickEnd);
    await checkDemoOrigin(view, demo);
    if (metrics) await selectMetric(view, id, href, sample.metric!, session.selection.id);
    const response = await pending;
    const actual = new URL(response.url());
    assertScope(actual, service, range);
    const data = await responseData<unknown>(response);
    if (metrics) {
      // A PromQL evaluation can carry a value from the previous collection into this receipt.
      expect(actual.searchParams.getAll('temporalAggregation')).toEqual(['rollup_samples:raw']);
      expect(data).toMatchObject({ datasource: 'greptime-sql', queryMode: 'observations' });
    }
    const payload = JSON.stringify(data);
    if (sample.traceId) expect(payload).toContain(sample.traceId);
    if (sample.marker && !sample.detail) expect(payload).toContain(sample.marker);
    if (sample.value !== undefined) expect(payload).toContain(String(sample.value));
    await checkDisplay(view, sample, range, href);
    expect(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await capture(view, id + '-' + sample.signal);
    evidence(id + '-' + sample.signal + '-explore', {
      sample,
      range,
      service,
      beforeClickEnd,
      href: href.pathname + href.search + target.hash,
      query: path + actual.search,
      sha256: sha256(payload),
      status: response.status()
    });
    await check?.(view, range);
  } finally {
    await view.close();
    await page.bringToFront();
  }
}

export async function prove(
  s: Session,
  d: DetectionResponse,
  samples: Sample[],
  suffix = 'received',
  check?: CheckExplore
) {
  const id = s.tag + '-' + suffix;
  expect(s.reports.includes(d)).toBe(true);
  evidence(id + '-receipt', { detectedAt: d.detectedAt, context: d.context, signals: d.signals, polling: d.polling });
  await capture(s.page, id + '-receipt', [s.page.locator('pre, .ant-message, input, textarea, [role=dialog]')]);
  for (const sample of samples) {
    await test.step(
      'Match ' + suffix + ' ' + sample.signal + ' in GreptimeDB and the opened Explore result',
      async () => {
        await read(s, id, d, sample);
        await explore(s, id, d, sample, check);
      }
    );
  }
}
