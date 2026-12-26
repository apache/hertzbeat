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

import { createServer } from 'node:http';
import { once } from 'node:events';
import { button, capture, evidence, exchange, expect, input, label, responseData, test } from './browser';
import { edge } from './managed';
import { addToHybrid } from './hybrid-merge';
import { launch } from './program';
import { prove, read, scrapeSeries } from './readback';
import { openGuide } from './source-changes';
import { observe, sha256, startCheck, withGuide, type Session } from './wizard';

async function declareHostIncident(
  view: Session['page'],
  s: Session,
  range: { start: number; end: number },
  count: number
) {
  const title = s.tag + ' host CPU receipt';
  await button(view, 'Chart actions').click();
  await button(view, 'Declare incident').click();
  const dialog = view.getByRole('dialog');
  await dialog.getByRole('textbox').fill(title);
  await dialog.getByRole('combobox').click();
  await label(view.locator('.ant-select-dropdown:visible'), 'SEV5').click();
  const saved = await exchange(view, 'PUT', /^\/api\/incidents\/[\da-f-]+$/, () =>
    button(dialog, 'Declare incident').click()
  );
  const { key } = await responseData<{ key: string }>(saved);
  const path = '/observability/incidents?id=' + key;
  await expect(view).toHaveURL(new URL(path, view.url()).href);
  const heading = view.getByRole('heading', { name: title, exact: true });
  await expect(heading).toBeVisible();
  const reloaded = await exchange(view, 'GET', '/api/incidents/' + key, () => view.reload());
  const document = await responseData<{
    signal: { reads: { frames: { data: [number, number][] }[] }[] };
  }>(reloaded);
  expect(document).toMatchObject({
    key,
    title,
    severity: 'SEV5',
    signal: {
      query: {
        ...range,
        serviceName: s.service.name,
        serviceNamespace: s.service.namespace,
        environment: s.service.environment
      },
      reads: [
        {
          queryMode: 'observations',
          params: { query: 'system_cpu_logical_count', temporalAggregation: 'rollup_samples:raw' }
        }
      ]
    }
  });
  const points = document.signal.reads[0].frames.flatMap(frame => frame.data);
  expect(points.some(([time, value]) => time >= range.start && time <= range.end && value === count)).toBe(true);
  await expect(heading).toBeVisible();
  await capture(view, s.tag + '-host-incident');
  evidence(s.tag + '-host-incident', { key, range, count, points });
}

async function hostMetrics(s: Session, phase: string) {
  const d = await observe(s, ['metrics']);
  const id = s.tag + '-' + phase;
  const all = await read(s, id + '-all', d, { signal: 'metrics' });
  const cpu = { signal: 'metrics' as const, metric: 'system_cpu_logical_count', last: false };
  const rows = await read(s, id + '-cpu', d, cpu);
  const count = Number(rows[0].greptime_value);
  expect(Number.isInteger(count)).toBe(true);
  expect(count).toBeGreaterThan(0);
  expect(all.length).toBeGreaterThan(1);
  const memory = await read(s, id + '-memory-source', d, {
    signal: 'metrics',
    metric: 'system_memory_usage_bytes',
    last: false
  });
  const used = Number(memory.find(x => Number(x.greptime_value) > 0)?.greptime_value);
  expect(Number.isSafeInteger(used)).toBe(true);
  expect(used).toBeGreaterThan(0);
  await prove(
    s,
    d,
    [{ ...cpu, value: count }],
    phase,
    phase === 'initial' ? (view, range) => declareHostIncident(view, s, range, count) : undefined
  );
  await prove(
    s,
    d,
    [{ signal: 'metrics', metric: 'system_memory_usage_bytes', last: false, value: used }],
    phase + '-memory'
  );
  return count;
}

test('Hybrid • real host CPU and memory in both JVM sessions', { tag: '@host' }, async ({ page, tag }) => {
  test.setTimeout(460_000);
  await withGuide(page, tag, { id: 'hertzbeat_host_metrics', supported: ['metrics'] }, async s => {
    const collector = edge(s);
    try {
      await startCheck(s);
      await collector.start();
      const count = await test.step('Verify host CPU and memory', () => hostMetrics(s, 'initial'));
      await collector.stop();
      await startCheck(s);
      await collector.start();
      const after = await test.step('Verify new samples and a stable logical CPU count', () =>
        hostMetrics(s, 'resumed'));
      expect(count).toBe(after);
    } finally {
      await collector.stop();
    }
    await addToHybrid(s, async added => {
      await startCheck(added);
      await hostMetrics(added, 'added');
    });
  });
});

async function health(s: Session, up: number) {
  const phase = up ? 'empty' : 'unreachable';
  const results = () => scrapeSeries(s.service);
  await expect
    .poll(async () => (await results()).rows.find(x => x.table_name === 'up')?.greptime_value, {
      timeout: 30_000,
      intervals: [500, 1500, 3000]
    })
    .toBe(up);
  const d = await observe(s, [], Date.now() + 2000);
  const data = await results();
  expect(data.rows.every(row => row.table_name === 'up' || String(row.table_name).startsWith('scrape_'))).toBe(true);
  evidence(s.tag + '-' + phase, { ...data, signals: d.signals });
}

test(
  'Hybrid • Prometheus excludes exporter health and empty scrapes, receives business samples across restart',
  { tag: '@prometheus' },
  async ({ page, tag }) => {
    test.setTimeout(505_000);
    await withGuide(
      page,
      tag,
      { id: 'hertzbeat_prometheus', supported: ['metrics'], instance: '127.0.0.1:19502' },
      async s => {
        const collector = edge(s);
        const metric = 'release_' + tag.replaceAll('-', '_') + '_orders';
        const requests: { path?: string; agent?: string; at: number; value?: number }[] = [];
        let value: number | undefined;
        const server = createServer((req, res) => {
          requests.push({ path: req.url, agent: req.headers['user-agent'], at: Date.now(), value });
          res.writeHead(req.url === '/metrics' ? 200 : 404, { 'Content-Type': 'text/plain; version=0.0.4' });
          res.end(
            value === undefined ? '# No samples\n' : `# TYPE ${metric} gauge\n${metric}{order="${tag}"} ${value}\n`
          );
        });
        const verify = async (phase: string, next: number) => {
          value = next;
          const d = await observe(s, ['metrics']);
          expect(requests.some(r => r.path === '/metrics' && r.value === next && r.at >= d.context.startedAt)).toBe(
            true
          );
          await prove(s, d, [{ signal: 'metrics', metric, value: next }], phase);
        };
        try {
          await startCheck(s);
          await collector.start();
          await test.step('Reject failed scrapes with up=0', async () => {
            await health(s, 0);
            expect(collector.failure(/Failed to scrape Prometheus endpoint/)).toBe(true);
          });
          await test.step('Reject an empty exporter even with up=1', async () => {
            server.listen(19502, '127.0.0.1');
            await once(server, 'listening');
            await health(s, 1);
            expect(requests.some(x => x.value === undefined)).toBe(true);
          });
          await test.step('Expose a uniquely named gauge and read back its exact value', () =>
            verify('business', 6581));
          await collector.stop();
          value = 6729;
          await startCheck(s);
          await collector.start();
          await test.step('Require a new scrape with a different value', () => verify('restarted', 6729));
          await collector.stop();
          value = undefined;
          await addToHybrid(s, async added => {
            await startCheck(added);
            value = 6907;
            const received = await observe(added, ['metrics']);
            const hit = requests.find(
              r => r.path === '/metrics' && r.value === 6907 && r.at >= received.context.startedAt
            );
            expect(hit).toBeDefined();
            evidence(added.tag + '-scrape', { metric, hit });
            await prove(added, received, [{ signal: 'metrics', metric, value: 6907 }]);
          });
          expect(requests.filter(request => request.path === '/metrics').length).toBeGreaterThanOrEqual(4);
          evidence(tag + '-scrapes', { metric, requests });
        } finally {
          try {
            await collector.stop();
          } finally {
            if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
          }
        }
      }
    );
  }
);

test(
  'Hybrid • start the local exporter copied from the wizard',
  { tag: '@prometheus-sample' },
  async ({ page, tag }) => {
    await withGuide(
      page,
      tag,
      {
        id: 'hertzbeat_prometheus',
        supported: ['metrics'],
        instance: '127.0.0.1:19512',
        localExporter: true
      },
      async s => {
        const collector = edge(s);
        const program = s.blocks.start_demo_target;
        expect(sha256(program)).toBe('6f6522077a4056dc2fd29d3a7bf0df3ceed0d7ac3d0c136901b8bc8dac05710a');
        const demo = launch(collector.dir, '/bin/bash', ['-ec', program], {}, 'terminal');
        try {
          await demo.ready(/http:\/\/127\.0\.0\.1:19512\/metrics/);
          await collector.start();
          const first = await startCheck(s);
          const result = await observe(s, ['metrics']);
          expect(demo.has(/GET \/metrics HTTP\/1\.1" 200/)).toBe(true);
          expect(first.context.startedAt).toBe(result.context.startedAt);
          await prove(s, result, [{ signal: 'metrics', metric: 'hertzbeat_sample_queue_depth', value: 42 }]);
        } finally {
          try {
            await collector.stop();
          } finally {
            await demo.stop();
          }
        }
        await test.step('Ctrl+C releases the sample port for the next attempt', async () => {
          expect(demo.live()).toBe(false);
          const next = createServer();
          next.listen(19512, '127.0.0.1');
          await once(next, 'listening');
          const rebound = next.address();
          await new Promise<void>(resolve => next.close(() => resolve()));
          expect(rebound).toMatchObject({ address: '127.0.0.1', port: 19512, family: 'IPv4' });
          expect(next.listening).toBe(false);
          evidence(tag + '-sample-target', {
            sha256: sha256(program),
            requests: demo.has(/GET \/metrics HTTP\/1\.1" 200/),
            rebound,
            portReleased: !demo.live() && !next.listening
          });
        });
        await test.step('Enter the same URL as an existing exporter without starting a second demo', async () => {
          await button(page, 'Edit').click();
          const url = input(page, 'Prometheus metrics URL');
          await url.clear();
          await url.fill('http://127.0.0.1:19512/metrics');
          await button(page, 'Next').click();
          const { guide, requested } = await openGuide(page, s.token);
          expect(requested.setup).not.toHaveProperty('launch');
          expect(requested.setup).toMatchObject({ hybrid: { metricsUrl: 'http://127.0.0.1:19512/metrics' } });
          expect(guide.blocks.some(block => block.id === 'start_demo_target')).toBe(false);
          await expect(page.locator('[data-guide-task="demo"], [data-guide-block="start_demo_target"]')).toHaveCount(0);
          await expect(page.locator('[data-guide-block="configure_source"]')).toHaveCount(1);
          await capture(page, tag + '-own-target');
        });
      }
    );
  }
);
