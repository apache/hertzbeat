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
import type { Page } from '@playwright/test';

import { evidence, expect, test } from './browser';
import { python } from './managed';
import { prove, query, windowOf, type Sample } from './readback';
import { platformName } from './sandbox';
import { observe, scriptGuide, startCheck, withGuide, type Session, type Selection } from './wizard';

type ProjectRun = {
  program: string;
  original: string;
  originalLauncher: string;
  launcher: string;
  cleanRestart?: boolean;
  switchProfile?: boolean;
  launchedAt: number;
  traceId?: string;
};

async function runProject(s: Session, mode: 'integrate' | 'switch' | 'restart') {
  const restart = mode === 'restart';
  const switchProfile = mode === 'switch';
  const { token, service, blocks, selection } = s;
  const supported = [...selection.supported, ...(selection.preview ?? [])];
  const anonymous = Boolean(selection.anonymousCollector);
  const grpc = Boolean(selection.grpcOnly);
  const result = await python<ProjectRun>(
    'sdk',
    { framework: selection.id, anonymous, grpc, project: true, restart, switchProfile, blocks, service, token },
    async () => {
      const initial = await startCheck(s);
      for (const name of supported) expect(initial.signals[name].status).toBe('waiting');
    }
  );
  expect(result).toMatchObject({
    framework: selection.id,
    tag: service.name,
    arch: platformName(),
    protocol: grpc ? 'grpc' : 'http/protobuf',
    anonymous,
    output: 'reserved 1, remaining 2'
  });
  expect(Boolean(result.cleanRestart)).toBe(restart);
  expect(Boolean(result.switchProfile)).toBe(switchProfile);
  for (const key of ['program', 'original', 'launcher', 'originalLauncher'] as const)
    expect(result[key]).toMatch(/^[a-f0-9]{64}$/);
  evidence(s.tag + '-runtime', result);
  const detected = await observe(s, supported);
  expect(result.launchedAt).toBeGreaterThanOrEqual(detected.context.startedAt);
  const range = windowOf(detected);
  const marker = 'reserveStock';
  const { rows } = await query(service, range, { signal: 'traces' });
  const spans = rows.filter(row => row.span_name === marker);
  expect(spans).toHaveLength(1);
  // Only Go and C++ inventory programs lack a client trace ID. Never infer a missing SDK receipt from SQL.
  const { traceId: clientTraceId, ...project } = result;
  const native = selection.id === 'go' || selection.id === 'cpp';
  if (native) expect(result).not.toHaveProperty('traceId');
  const traceId = native ? spans[0].trace_id : clientTraceId;
  if (typeof traceId !== 'string') throw new Error('Missing reservation trace ID');
  expect(traceId).toMatch(/^[a-f0-9]{32}$/);
  expect(traceId).not.toBe('0'.repeat(32));
  expect(spans[0].trace_id).toBe(traceId);
  expect(spans[0].span_id).toMatch(/^[a-f0-9]{16}$/);
  expect(spans[0].span_id).not.toBe('0'.repeat(16));
  const samples: Sample[] = [{ signal: 'traces', traceId, marker, detail: true }];
  if (selection.id !== 'elixir') {
    const { rows: logs } = await query(service, range, { signal: 'logs' });
    const body = 'Started reserveStock';
    const started = logs.filter(log => log.body === body);
    expect(started).toHaveLength(1);
    expect(started[0].trace_id).toBe(traceId);
    expect(started[0].span_id).toBe(spans[0].span_id);
    samples.push(
      { signal: 'logs', traceId, marker: body },
      { signal: 'metrics', metric: 'hertzbeat_operation_calls_total', value: 1 }
    );
  }
  await prove(s, detected, samples);
  return { ...project, traceId };
}

async function switchSwiftToDirect(s: Session, first: ProjectRun & { traceId: string }) {
  const page = await s.page.context().newPage();
  try {
    const selection: Selection = {
      id: 'swift',
      recipe: 'swift_sdk',
      supported: s.selection.supported,
      sdkMode: 'integrate'
    };
    let traceId = '';
    await withGuide(page, s.tag + '-direct', selection, async direct => {
      expect(Boolean(direct.token)).toBe(true);
      expect(Object.values(s.blocks).some(block => block.includes(direct.token))).toBe(false);
      for (const key of ['sdk_setup', 'sdk_target', 'sdk_example', 'sdk_call']) {
        expect(direct.blocks[key] === s.blocks[key]).toBe(true);
      }
      const switched = await runProject(direct, 'switch');
      expect(switched.program).toBe(first.program);
      expect(switched.original).toBe(first.original);
      expect(switched.launcher).toBe(first.launcher);
      expect(switched.traceId).not.toBe(first.traceId);
      traceId = switched.traceId;
    });
    expect(traceId).toMatch(/^[a-f0-9]{32}$/);
    return traceId;
  } finally {
    await page.close();
    await s.page.bringToFront();
  }
}

export async function verifyExistingProject(page: Page, tag: string, selection: Selection) {
  await withGuide(page, tag + '-project', { ...selection, sdkMode: 'integrate' }, async s => {
    const first = await test.step('Apply only the guide edits to an existing inventory application', () =>
      runProject(s, 'integrate'));
    expect(first.originalLauncher).toBe(first.launcher);
    let directTrace: string | undefined;
    if (selection.id === 'swift' && selection.anonymousCollector) {
      expect(s.token).toBe('');
      expect(s.blocks.configure_exporter.startsWith('unset OTEL_EXPORTER_OTLP_HEADERS\n')).toBe(true);
      directTrace = await test.step('Switch the same Swift binary to authenticated HTTP without rebuilding', () =>
        switchSwiftToDirect(s, first));
    }
    const script = await test.step('Switch the same service to an existing launcher and save its configuration', () =>
      scriptGuide(s));
    const second = await test.step('Restart with a clean environment and match a second business operation', () =>
      runProject(script, 'restart'));
    expect(second.program).toBe(first.program);
    expect(second.original).toBe(first.original);
    expect(second.originalLauncher).toBe(first.originalLauncher);
    expect(second.launcher).not.toBe(first.launcher);
    expect(second.traceId).not.toBe(first.traceId);
    if (directTrace) expect(second.traceId).not.toBe(directTrace);
  });
}
