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

import { restoreEndpoint } from './wizard-inputs';
import { troubleshoot } from './guide-steps';
import { evidence, expect, test } from './browser';
import { localProbe } from './telemetrygen';
import { edge } from './managed';
import { send } from './otlp';
import { prove, query, read } from './readback';
import { observe, revoke, signals, startCheck, withGuide, type DetectionResponse, type Session } from './wizard';
import { addToHybrid } from './hybrid-merge';

const hybrid = { id: 'hertzbeat_hybrid_collector' as const, supported: signals };
async function empty(s: Session, d: DetectionResponse, suffix: string) {
  for (const signal of signals) await read(s, s.tag + '-' + suffix, d, { signal }, true);
}
async function roundTrip(s: Session, wire: 'http' | 'grpc', suffix: string) {
  const batch = await send(s, wire, suffix);
  const d = await observe(s, signals);
  await prove(s, d, batch.samples, suffix);
}

test(
  'Hybrid • HTTP and gRPC all signals, child recovery and full Java restart',
  { tag: '@otlp' },
  async ({ page, tag }) => {
    test.setTimeout(560_000);
    await withGuide(page, tag, hybrid, async s => {
      const collector = edge(s);
      try {
        await collector.start();
        await localProbe(s, ['http', 'grpc']);
        await startCheck(s);
        await test.step('Receive three marked protobuf signals over HTTP', () => roundTrip(s, 'http', 'before'));
        await collector.recover();
        await startCheck(s);
        await test.step('A replacement child receives only the next gRPC batch', async () => {
          const idle = await observe(s, [], Date.now() + 1500);
          await empty(s, idle, 'idle');
          await roundTrip(s, 'grpc', 'recovered');
        });
        await collector.stop();
        await startCheck(s);
        await collector.start();
        await test.step('Read all signals from a fresh JVM and Go runtime', () => roundTrip(s, 'http', 'restarted'));
      } finally {
        await collector.stop();
      }
      await addToHybrid(s, added => localProbe(added, ['http', 'grpc']));
    });
  }
);

test(
  'Hybrid • wrong service, namespace, environment, instance, time and partial reception',
  { tag: '@mismatch' },
  async ({ page, tag }) => {
    test.setTimeout(240_000);
    await withGuide(page, tag, hybrid, async s => {
      const collector = edge(s);
      try {
        await startCheck(s);
        await collector.start();
        await test.step('Write all five counterexamples, verify them in their own scopes and reject them here', async () => {
          const axes = ['name', 'namespace', 'environment', 'serviceInstanceId', 'time'] as const;
          const controls = [];
          for (const [index, key] of axes.entries()) {
            controls.push(await send(s, index % 2 ? 'grpc' : 'http', 'wrong' + index, signals, key));
          }
          const none = await observe(s, [], Date.now() + 8500);
          await empty(s, none, 'wrong');
          await troubleshoot(page, signals, tag + '-wrong-help', 'scope');
          for (const [index, { v, samples, identity }] of controls.entries()) {
            for (const sample of samples) {
              const range = { start: v.time - 150, end: v.time + 150 };
              const result = await query(identity, range, sample);
              evidence(tag + '-counterexample-' + index + '-' + sample.signal, { range, identity, sample, ...result });
              expect(result.rows.length).toBeGreaterThan(0);
              if (sample.traceId) expect(result.rows.map(row => row.trace_id)).toContain(sample.traceId);
              else expect(result.rows.map(row => row.greptime_value)).toContain(sample.value);
            }
          }
        });
        await test.step('Enable only the two observed signals then complete with a metric', async () => {
          const partial = await send(s, 'http', 'partial', ['logs', 'traces']);
          const d = await observe(s, ['logs', 'traces'], Date.now() + 1200);
          await read(s, tag + '-missing', d, { signal: 'metrics' }, true);
          await troubleshoot(page, ['metrics'], tag + '-missing-help');
          await prove(s, d, partial.samples, 'partial');
          const metric = await send(s, 'grpc', 'completion', ['metrics']);
          await prove(s, await observe(s, signals), metric.samples, 'complete');
        });
      } finally {
        await collector.stop();
      }
    });
  }
);

for (const mode of ['revoked', 'unreachable'] as const) {
  test('Hybrid • ' + mode + ' upstream never confirms received data', { tag: `@${mode}` }, async ({ page, tag }) => {
    test.setTimeout(275_000);
    const bad = mode === 'unreachable';
    try {
      await withGuide(page, tag, { ...hybrid, badAddress: bad }, async s => {
        const collector = edge(s);
        try {
          await startCheck(s);
          await collector.start();
          if (!bad)
            await test.step('Confirm a working batch then revoke the actual test credential', async () => {
              await roundTrip(s, 'grpc', 'valid');
              await revoke(page, tag);
              await startCheck(s);
            });
          await test.step('Verify local acceptance, upstream failure, pending receipt and empty database', async () => {
            for (const wire of ['grpc', 'http'] as const) await send(s, wire, 'rejected_' + wire);
            const d = await observe(s, [], Date.now() + 16_000);
            await empty(s, d, mode);
            await troubleshoot(page, signals, tag + '-' + mode + '-help', bad ? 'network' : 'credentials');
            const pattern = bad
              ? /connection refused/i
              : /401 Unauthorized|403 Forbidden|unauthenticated|permission denied/i;
            expect(collector.failure(pattern)).toBe(true);
            evidence(tag + '-' + mode, { upstreamRefused: true, signals: d.signals, context: d.context });
          });
        } finally {
          await collector.stop();
        }
      });
    } finally {
      if (bad) await restoreEndpoint(page);
    }
  });
}
