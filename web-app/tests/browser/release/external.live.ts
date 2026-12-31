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
import { appendFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { evidence, expect, test } from './browser';
import { copiedArgs, launch, sampleFile, scratch, tokenEnvironment, write } from './program';
import { installedArchive } from './install-archive';
import { send } from './otlp';
import { prove, query, read } from './readback';
import { localProbe } from './telemetrygen';
import { withContrib } from './contrib';
import { existingContrib, existingVector } from './external-merge';
import { observe, sha256, signals, startCheck, withGuide, type Session } from './wizard';

for (const wire of ['http', 'grpc'] as const) {
  test(
    'external Collector • use the complete copied configuration over ' + wire,
    { tag: `@contrib-${wire}` },
    async ({ page, tag }) => {
      test.setTimeout(300_000);
      await withGuide(
        page,
        tag,
        { id: 'opentelemetry_collector', supported: signals, grpcOnly: wire === 'grpc' },
        async s => {
          await withContrib(
            s,
            wire,
            async () => {
              await localProbe(s, [wire]);
              await startCheck(s);
              const batch = await send(s, wire, wire);
              await prove(s, await observe(s, signals), batch.samples);
            },
            bin => existingContrib(s, bin, wire)
          );
        }
      );
    }
  );
}

// Run only the reviewed installer. Its sole network input is the release archive, fetched
// and verified in the dependency step before entering the loopback-only namespace.
function installVector(s: Session, dir: string) {
  const hash = '608693a8282198e7949cda0b3ac4ed0a81442dfc38e0271e71f384f10351d2e2';
  const script = s.blocks.install_vector;
  expect(sha256(script)).toBe('ba6cc5f1e10b48adadb986847460c1aa445c73c920ae497bde7db357b8e37ee6');
  const url =
    'https://github.com/vectordotdev/vector/releases/download/v0.64.0/vector-0.64.0-aarch64-unknown-linux-gnu.tar.gz';
  const output = installedArchive(dir, script, 'VECTOR', url, hash);
  expect(output).toContain('vector.tar.gz: OK');
  expect(output).toContain('vector 0.64.0');
  const bin = join(dir, '.hertzbeat-vector/vector');
  expect(statSync(bin).mode & 0o777).toBe(0o700);
  expect(s.blocks.start_vector).toBe('./.hertzbeat-vector/vector --config vector.yaml');
  expect(s.blocks.configure_source.includes(s.token)).toBe(false);
  write(dir, 'vector.yaml', s.blocks.configure_source);
  sampleFile(dir, s.blocks.create_sample);
  evidence(s.tag + '-installation', { url, hash, sha256: sha256(readFileSync(bin)), output });
  return bin;
}

test(
  'Vector • pinned glibc installation and offline log delivery after restart',
  { tag: '@vector' },
  async ({ page, tag }) => {
    test.setTimeout(300_000);
    await withGuide(page, tag, { id: 'vector', supported: ['logs'] }, async s => {
      const dir = scratch(tag);
      const bin = await test.step('Install the pinned archive using the copied installer', () => installVector(s, dir));
      const log = join(dir, 'hertzbeat-sample.log');
      const file = join(dir, '.hertzbeat-vector/state/sample_file/checkpoints.json');
      const run = () =>
        launch(
          dir,
          bin,
          copiedArgs(s.blocks.start_vector, './.hertzbeat-vector/vector --config vector.yaml'),
          tokenEnvironment(s.blocks.configure_environment, s.token)
        );
      const first = tag + '-start',
        second = tag + '-offline',
        third = tag + '-resumed';
      const append = (marker: string) => appendFileSync(log, marker + '\n');
      const start = (await startCheck(s)).context.startedAt;
      let child = run();
      try {
        await test.step('Check idle state before appending the first record', async () => {
          await child.ready(/Vector has started|Starting file server/);
          child.identity('vector1', tag, s.token, true, 'vector.yaml');
          const d = await observe(s, [], Date.now() + 1500);
          await read(s, tag + '-idle', d, { signal: 'logs' }, true);
          sampleFile(dir, s.blocks.append_sample, first);
        });
        await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker: first }]);
        await test.step('Verify the persisted byte offset, append while down and restart', async () => {
          await child.stop();
          const checkpoint = JSON.parse(readFileSync(file, 'utf8')) as { checkpoints: { position: number }[] };
          const bytes = statSync(log).size;
          expect(checkpoint.checkpoints.map(c => c.position)).toEqual([bytes]);
          evidence(tag + '-offset', { bytes, checkpoint });
          await startCheck(s);
          append(second);
          child = run();
          await child.ready(/Vector has started|Starting file server/);
          child.identity('vector2', tag, s.token, true, 'vector.yaml');
        });
        await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker: second, exclude: first }], 'resume');
        await test.step('Check exactly one copy of each record across both processes', async () => {
          append(third);
          const results = () => query(s.service, { start, end: Date.now() }, { signal: 'logs' });
          await expect.poll(async () => (await results()).rows.length).toBe(3);
          await child.stop();
          const data = await results();
          expect(data.rows.map(row => (JSON.parse(row.body as string) as { message: string }).message).sort()).toEqual(
            [first, second, third].sort()
          );
          evidence(tag + '-offset-final', data);
        });
      } finally {
        await child.stop();
      }
      await existingVector(s, bin);
    });
  }
);
