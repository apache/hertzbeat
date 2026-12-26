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

import { join } from 'node:path';
import { button, evidence, expect, test } from './browser';
import type { edge } from './managed';
import { execute } from './program';
import { query } from './readback';
import { startCheck, type Session } from './wizard';

async function copyCheckpoint(s: Session) {
  const panel = s.page.locator('[data-guide-traffic="start"] [data-log-readiness]');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('until the time advances twice');
  await expect(panel).toContainText('Empty files and files with saved offsets');
  await expect(panel).toContainText('Started watching file');
  await expect(panel).toContainText('logs/otel-runtime.log');
  await expect(panel).toContainText(s.recipe === 'nginx' ? 'send a fresh request' : 'append a fresh line');
  await expect(panel).toContainText('Start a new check first');
  await button(panel, 'Copy checkpoint command').click();
  await expect(button(panel, 'Copied')).toBeVisible();
  const copied = await s.page.evaluate(async () => {
    const text = await navigator.clipboard.readText();
    await navigator.clipboard.writeText('');
    return text;
  });
  expect(s.service.name).toMatch(/^[a-z0-9-]+$/);
  expect(copied).toBe("stat -c '%y' -- 'data/otel-runtime/receiver_filelog_" + s.service.name + "'");
  await expect(panel.locator('code')).toHaveText(copied);
  return copied;
}

function confirmPolling(s: Session, dir: string, command: string, stage: 'initial' | 'resumed') {
  return test.step('Follow the guide and observe two updates to this file receiver’s checkpoint', async () => {
    const times: string[] = [];
    await expect(() => {
      const time = execute(join(dir, 'edge'), '/bin/bash', ['-e'], {}, command);
      expect(time).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+ \+0000$/);
      if (time > (times.at(-1) ?? '')) times.push(time);
      expect(times).toHaveLength(3);
    }).toPass({ timeout: 15_000, intervals: [250, 500] });
    evidence(s.tag + '-checkpoint-' + stage, { command, times });
  });
}

export async function startLogCheck(s: Session, collector: ReturnType<typeof edge>, launch = collector.start) {
  const before = Date.now();
  await launch();
  const command = await copyCheckpoint(s);
  await confirmPolling(s, collector.dir, command, 'initial');
  const first = await startCheck(s);
  expect(first.signals.logs.status).toBe('waiting');
  return {
    start: first.context.startedAt,
    // Query the startup interval after export so a buffered replay cannot pass an early empty check.
    excludeReplay: async () => {
      const range = { start: before, end: first.context.startedAt };
      const result = await query(s.service, range, { signal: 'logs' });
      expect(result.rows).toEqual([]);
      evidence(s.tag + '-before-check', { range, ...result });
    },
    confirmResume: () => confirmPolling(s, collector.dir, command, 'resumed')
  };
}
