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

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evidence, expect, test } from './browser';
import { loadEnvironment, mergedGuide, mergeTarget } from './merge-guide';
import { launch, write } from './program';
import { prove, query, type Sample } from './readback';
import { observe, sha256, startCheck, type Session } from './wizard';

type Process = ReturnType<typeof launch>;
export type Existing = {
  cwd: string;
  file: string;
  bin: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  before: string;
  merge: (s: Session) => string;
  ready: (process: Process) => Promise<void>;
  send: (process: Process, s: Session, updated: boolean) => Promise<Sample[]> | Sample[];
  validate?: () => void;
  preserved?: (process: Process, marker: string) => Promise<void>;
  checkpoint?: () => void;
};
type Relay = (s: Session, dir: string, env: NodeJS.ProcessEnv) => Promise<Process>;

async function exercise(s: Session, plan: Existing, credentials?: NodeJS.ProcessEnv) {
  const updated = credentials !== undefined;
  const env = { ...plan.env, ...credentials };
  plan.validate?.();
  const child = launch(plan.cwd, plan.bin, plan.args, env);
  try {
    await plan.ready(child);
    child.identity(updated ? 'updated' : 'prior', s.tag, s.token, Boolean(env.HERTZBEAT_TOKEN), plan.file);
    const start = updated ? (await startCheck(s)).context.startedAt : 0;
    if (updated) await observe(s, [], Date.now() + 1400);
    const samples = await plan.send(child, s, updated);
    const marker = samples.find(sample => sample.signal === 'logs')?.marker;
    if (!marker) throw new Error('A real log marker is required');
    if (plan.preserved) await plan.preserved(child, marker);
    else await child.ready(new RegExp(marker));
    expect(child.live()).toBe(true);
    if (updated) {
      await prove(s, await observe(s, s.selection.supported), samples);
      const read = await query(s.service, { start, end: Date.now() }, { signal: 'logs' });
      expect(read.rows).toHaveLength(1);
      expect(String(read.rows[0]?.body)).toContain(marker);
    }
    return marker;
  } finally {
    await child.stop(s.recipe === 'logstash');
  }
}

async function apply(s: Session, dir: string, plan: Existing, previous: string, relay?: Relay) {
  const file = join(plan.cwd, plan.file);
  const token = loadEnvironment(dir, s);
  const configuration = plan.merge(s);
  expect(configuration.includes(s.token)).toBe(false);
  expect(readFileSync(file, 'utf8')).toEqual(plan.before);
  expect(configuration).not.toEqual(plan.before);
  writeFileSync(file, configuration);
  expect(readFileSync(file, 'utf8')).toEqual(configuration);
  const bridge = await relay?.(s, dir, token);
  try {
    const current = await exercise(s, plan, relay ? {} : token);
    expect(current).not.toBe(previous);
    if (bridge) expect(bridge.live()).toBe(true);
    const key = 'merge_' + s.recipe;
    const fragment = s.blocks[key] ?? s.blocks.merge_source;
    evidence(s.tag + '-applied', {
      file: plan.file,
      original: sha256(plan.before),
      updated: sha256(configuration),
      fragment: sha256(fragment),
      previous,
      current,
      relay: Boolean(bridge),
      ...(s.blocks.merge_pipeline ? { pipeline: sha256(s.blocks.merge_pipeline) } : {})
    });
  } finally {
    await bridge?.stop();
  }
}

export async function existingSender(original: Session, dir: string, plan: Existing, relay?: Relay) {
  const target = mergeTarget(original);
  write(plan.cwd, plan.file, plan.before);
  const page = await original.page.context().newPage();
  try {
    const s = await test.step('Select the existing setup and copy the merge fragments and saved environment', () =>
      mergedGuide(page, target));
    const previous = await test.step('Prove the original output before applying any changes', () => exercise(s, plan));
    plan.checkpoint?.();
    await test.step('Restart the same sender, preserve the original output and query the new destination', () =>
      apply(s, dir, plan, previous, relay));
  } finally {
    await page.close();
  }
}

export function line(s: Session, updated: boolean) {
  return s.service.name + (updated ? '-forwarded' : '-previous');
}
export function markerSample(s: Session, updated: boolean): Sample[] {
  return [{ signal: 'logs', marker: line(s, updated), ...(updated ? { exclude: line(s, false) } : {}) }];
}
