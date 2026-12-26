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
import { evidence, expect, test } from './browser';
import { python } from './managed';
import { verifyExistingProject } from './project';
import { prove, query, windowOf, type Sample } from './readback';
import { platformName } from './sandbox';
import { observe, signals, startCheck, withGuide, type Selection, type Session, type Signal } from './wizard';

import { existingApplication, persistLaunch, type ApplicationSession } from './startup-script';
import { apps } from './sources';

type BusinessApplication = {
  origin: 'release-business-fixture';
  framework: string;
  entrypoint: string;
  sourceSHA256: Record<string, string>;
  buildSHA256: string | null;
  applicationSHA256: string;
  request: 'loopback' | 'php-proc-loopback' | 'laravel-kernel';
  springProfile: string | null;
};

type Runtime = {
  arch: string;
  tag: string;
  framework: string;
  versions: Record<string, unknown>;
  traceId: string | null;
  protocol: string;
  cleanRestart?: boolean;
  entrypoint?: string;
  existingApplication?: BusinessApplication;
  applicationOrigin?: 'release-business-fixture' | 'wizard-example';
  orderMarker?: 'warehouse order' | 'order';
  examples: Record<string, string>;
};

const digest = /^[0-9a-f]{64}$/;

function verifyProgram(s: ApplicationSession, result: Runtime, grpc: boolean, restart: boolean) {
  if (!['java', 'nodejs', 'php', 'dotnet'].includes(s.selection.id)) return;
  const business = Boolean(s.selection.startScript || s.entrypoint || restart);
  expect(result.applicationOrigin).toBe(business ? 'release-business-fixture' : 'wizard-example');
  expect(result.orderMarker).toBe(business ? 'warehouse order' : 'order');
  expect(result.versions.applicationSHA256).toMatch(digest);
  if (business) expect(result.examples).toEqual({});
  else expect(result.examples.example_source).toMatch(digest);
  if (grpc) {
    expect(result.existingApplication).toBeUndefined();
    return;
  }
  verifyBusinessFixture(s, result, business);
}

function verifyBusinessFixture(s: ApplicationSession, result: Runtime, business: boolean) {
  const fixture = result.existingApplication!;
  expect(fixture).toMatchObject({
    origin: 'release-business-fixture',
    framework: result.framework,
    request:
      result.framework === 'laravel' ? 'laravel-kernel' : result.framework === 'php' ? 'php-proc-loopback' : 'loopback',
    springProfile: s.selection.startScript ? 'wrapper' : null
  });
  if (s.selection.startScript) expect(fixture.entrypoint).toBe('checkout.jar');
  if (s.entrypoint) expect(fixture.entrypoint).toBe(s.entrypoint);
  expect(Object.keys(fixture.sourceSHA256).length).toBeGreaterThan(0);
  for (const sha of Object.values(fixture.sourceSHA256)) expect(sha).toMatch(digest);
  if (['java', 'dotnet'].includes(s.selection.id)) expect(fixture.buildSHA256).toMatch(digest);
  else expect(fixture.sourceSHA256[fixture.entrypoint]).toBe(fixture.applicationSHA256);
  expect(fixture.applicationSHA256).toMatch(digest);
  if (business) expect(result.versions.applicationSHA256).toBe(fixture.applicationSHA256);
  else expect(result.versions.applicationSHA256).not.toBe(fixture.applicationSHA256);
}

function installedVersions(result: Runtime) {
  const versions = { ...result.versions };
  delete versions.applicationSHA256;
  const lock = ['node', 'express'].includes(result.framework)
    ? 'packageLock'
    : ['php', 'laravel'].includes(result.framework)
      ? 'composerLock'
      : undefined;
  if (lock) {
    expect(versions[lock]).toMatch(digest);
    expect(versions.dependenciesSHA256).toMatch(digest);
    delete versions[lock];
  }
  return versions;
}

function applicationPhase(s: ApplicationSession, restart: boolean) {
  if (restart) return 'restart';
  return s.entrypoint ? 'direct' : 'received';
}

async function runApplication(s: ApplicationSession, framework: string, grpc: boolean, restart: boolean) {
  const result = await python<Runtime>(
    'workload',
    {
      framework,
      startScript: Boolean(s.selection.startScript),
      pythonPrefix: s.pythonPrefix,
      entrypoint: s.entrypoint,
      restart,
      blocks: s.blocks,
      service: s.service,
      token: s.token,
      grpc
    },
    async () => {
      const initial = await startCheck(s);
      for (const signal of received(s.selection.id)) expect(initial.signals[signal].status).toBe('waiting');
    }
  );
  expect(result).toMatchObject({
    arch: platformName(),
    tag: s.tag,
    framework,
    protocol: grpc ? 'grpc' : 'http/protobuf'
  });
  expect(Object.keys(result.versions).length).toBeGreaterThan(0);
  if (s.selection.id !== 'python') expect(result.traceId).toMatch(/^[0-9a-f]{32}$/);
  expect(Boolean(result.cleanRestart)).toBe(restart);
  expect(result.entrypoint).toBe(s.entrypoint);
  verifyProgram(s, result, grpc, restart);
  const phase = applicationPhase(s, restart);
  evidence(s.tag + (phase === 'received' ? '' : '-' + phase) + '-runtime', result);
  return result;
}

function received(id: string): Signal[] {
  if (id === 'nodejs') return ['metrics', 'traces'];
  if (id === 'php') return ['traces'];
  return signals;
}

async function orderSpan(
  s: Session,
  range: ReturnType<typeof windowOf>,
  traceId: string,
  origin: Runtime['applicationOrigin']
): Promise<Sample> {
  const trace: Sample = { signal: 'traces', marker: s.tag, traceId, detail: true };
  if (!origin) return trace;
  // The example and the business order share a suffix. Require the complete order path.
  const { rows } = await query(s.service, range, trace);
  const marker = (origin === 'release-business-fixture' ? '/warehouse/orders/' : '/orders/') + s.tag;
  const orders = rows.filter(row => {
    if (row.trace_id !== traceId) return false;
    const attrs = row.span_attributes as Record<string, unknown>;
    const url = attrs['url.full'];
    return typeof url === 'string' && new URL(url).pathname === marker && attrs['http.response.status_code'] === 200;
  });
  expect(orders).toHaveLength(1);
  const spanId = String(orders[0].span_id);
  expect(spanId).toMatch(/^[0-9a-f]{16}$/);
  return { ...trace, spanId, marker };
}

async function application(s: ApplicationSession, framework: string, grpc: boolean, restart = false) {
  const id = s.selection.id;
  const all = received(id);
  const result = await test.step(
    restart
      ? 'Run the original script with only the saved configuration'
      : 'Launch the copied exporter and application, propagate one order',
    () => runApplication(s, framework, grpc, restart)
  );
  const d = await observe(s, all);
  let traceId = result.traceId;
  const samples: Sample[] = [];
  if (all.includes('logs')) {
    const marker =
      id === 'dotnet'
        ? 'Shipped {Order}'
        : 'Shipped ' + s.tag + (id === 'go' ? ' ' + String(result.versions.value) + ' bytes' : '');
    const { rows } = await query(s.service, windowOf(d), { signal: 'logs' });
    const log = rows.find(row => String(row.body).includes(marker) && row.trace_id);
    expect(log).toBeTruthy();
    if (id === 'dotnet') expect(log!.log_attributes).toMatchObject({ Order: s.tag });
    if (!traceId) traceId = String(log!.trace_id);
    expect(log!.trace_id).toBe(traceId);
    samples.push({ signal: 'logs', marker, traceId });
  }
  expect(traceId).toMatch(/^[0-9a-f]{32}$/);
  samples.push(await orderSpan(s, windowOf(d), traceId!, result.applicationOrigin));
  if (id === 'go') {
    samples.push({ signal: 'metrics', metric: 'hb_order_response_size', value: Number(result.versions.value) });
  } else if (all.includes('metrics')) {
    // A single request also generates client and process metrics. Read the order's
    // server counter in the receipt window, independent of the number of physical rows.
    const metric =
      id === 'python' ? 'http_server_duration_milliseconds_count' : 'http_server_request_duration_seconds_count';
    samples.push({ signal: 'metrics', metric, value: 1, last: false });
  }
  await prove(s, d, samples, applicationPhase(s, restart));
  return { ...result, traceId };
}

async function verifyRestart(s: Session, framework: string, first: Runtime) {
  const saved = await persistLaunch(s);
  const next = await application(saved, framework, false, true);
  expect(next.traceId).not.toBe(first.traceId);
  expect(next.versions.applicationSHA256).toMatch(/^[0-9a-f]{64}$/);
  expect(next.existingApplication).toEqual(first.existingApplication);
  expect(next.versions).toEqual(first.versions);
}

for (const [framework, id, choice, recipe] of apps) {
  for (const wire of ['http', 'grpc']) {
    test(choice + ' • real application via ' + wire, { tag: `@${framework}-${wire}` }, async ({ page, tag }) => {
      const grpcOnly = wire === 'grpc';
      const restart = !grpcOnly && framework !== 'spring' && framework !== 'go';
      const existing = !grpcOnly && ['java', 'nodejs', 'php', 'dotnet'].includes(id);
      if (restart || existing) test.setTimeout(existing ? 390_000 : 255_000);
      if (framework === 'go') test.setTimeout(350_000);
      const preview: Signal[] =
        id === 'python' || (platformName() === 'amd64' && ['go', 'dotnet'].includes(id)) ? ['logs'] : [];
      const selection: Selection = {
        id,
        choice,
        recipe,
        grpcOnly,
        preview,
        supported: received(id).filter(signal => !preview.includes(signal))
      };
      await withGuide(page, tag, selection, async s => {
        const first = await application(s, framework, grpcOnly);
        let previous = first;
        if (existing) {
          previous = await application(await existingApplication(s), framework, false);
          expect(previous.traceId).not.toBe(first.traceId);
          expect(previous.existingApplication).toEqual(first.existingApplication);
          expect(previous.versions.applicationSHA256).not.toBe(first.versions.applicationSHA256);
          expect(installedVersions(previous)).toEqual(installedVersions(first));
        }
        if (restart) await verifyRestart(s, framework, previous);
      });
      if (framework === 'go') await verifyExistingProject(page, tag, selection);
    });
  }
}

test(
  'Spring Boot • existing script changes directory before launching the JVM',
  { tag: '@spring-script-http' },
  async ({ page, tag }) => {
    test.setTimeout(255_000);
    await withGuide(
      page,
      tag,
      {
        id: 'java',
        choice: 'Spring Boot',
        recipe: 'java_spring_boot_zero_code',
        supported: signals,
        startScript: true
      },
      async s => {
        const first = await application(s, 'spring', false);
        await verifyRestart(s, 'spring', first);
      }
    );
  }
);
