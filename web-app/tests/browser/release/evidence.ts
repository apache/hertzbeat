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

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
  TestStep
} from '@playwright/test/reporter';
import { evidenceRoot, platformName, requireSandbox } from './sandbox';

function checks(steps: TestStep[]): number {
  return steps.reduce((total, step) => total + Number(step.category === 'expect') + checks(step.steps), 0);
}

function actions(steps: TestStep[]): { name: string; checks: number; ms: number; passed: boolean }[] {
  return steps.flatMap(step =>
    step.category === 'test.step'
      ? [
          {
            name: step.title,
            ms: step.duration,
            passed: !step.error && step.duration >= 0,
            checks: checks(step.steps)
          },
          ...actions(step.steps)
        ]
      : actions(step.steps)
  );
}

function entry(test: TestCase, result: TestResult) {
  return {
    title: test.title,
    caseId: test.tags[0]?.slice(1),
    round: test.repeatEachIndex + 1,
    retry: result.retry,
    result: result.status,
    ms: result.duration,
    start: result.startTime.toISOString(),
    checks: checks(result.steps),
    actions: actions(result.steps),
    diagnostic:
      result.status === 'passed'
        ? undefined
        : {
            file: result.error?.location?.file
              .split('/')
              .pop()
              ?.match(/^[a-zA-Z0-9.-]+\.ts$/)?.[0],
            line: result.error?.location?.line,
            helper: result.error?.message?.match(
              /(?:sender|managed|workload|sdk|orders) failed, source lines [0-9,]+/
            )?.[0]
          },
    errors: result.errors.map(error => error.location?.line ?? null)
  };
}

function reportFailure(record: ReturnType<typeof entry>, result: TestResult) {
  const failure = record.actions.findLast(action => !action.passed);
  const location = result.error?.location;
  process.stderr.write(
    (failure?.name ?? 'fixture') + ' ' + (location?.file.split('/').pop() ?? '') + ':' + (location?.line ?? '?') + '\n'
  );
  if (process.env.HB_RELEASE_DEBUG === '1') printSource(result);
}

function printSource(result: TestResult) {
  const message = result.error?.message?.match(/(?:sender|managed|workload|sdk|orders) failed, source lines [0-9,]+/);
  if (message) process.stderr.write(message[0] + '\n');
  const frame = result.error?.stack?.split('\n').filter(line => /^ +at .+\/tests\/browser\/release\//.test(line));
  process.stderr.write((frame?.join('\n') ?? '') + '\n');
}

// Do not persist raw Playwright errors, request bodies, headers, selectors or clipboard values.
export default class ReleaseEvidence implements Reporter {
  private records: ReturnType<typeof entry>[] = [];
  private expected = 0;
  private output = evidenceRoot();

  onBegin(_config: FullConfig, suite: Suite) {
    requireSandbox();
    this.expected = suite.allTests().length;
    const cases = new Set<string>();
    for (const t of suite.allTests()) {
      const id = t.tags[0];
      const key = id + '-' + t.repeatEachIndex;
      if (t.tags.length !== 1 || !/^@[a-z0-9_-]+$/.test(id) || cases.has(key))
        throw new Error('Each release case requires exactly one unique tag');
      cases.add(key);
    }
    mkdirSync(this.output, { recursive: true, mode: 0o700 });
    writeFileSync(join(this.output, 'started.json'), JSON.stringify({ expected: this.expected }), { flag: 'wx' });
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const record = entry(test, result);
    this.records.push(record);
    writeFileSync(join(this.output, 'results.json'), JSON.stringify(this.records, null, 2));
    process.stdout.write(`${record.result} ${record.round} ${test.title} (${record.checks} checks)\n`);
    if (result.status !== 'passed') reportFailure(record, result);
  }

  onEnd(result: FullResult) {
    const failed = this.records.filter(
      record =>
        record.result !== 'passed' ||
        !record.caseId ||
        record.retry ||
        !record.actions.length ||
        record.actions.some(action => !action.passed || !action.checks)
    );
    const passed =
      result.status === 'passed' && this.expected > 0 && this.records.length === this.expected && !failed.length;
    const summary = {
      arch: platformName(),
      passed,
      expected: this.expected,
      finished: this.records.length,
      invalid: failed.map(record => record.title)
    };
    writeFileSync(join(this.output, 'summary.json'), JSON.stringify(summary, null, 2));
    process.stdout.write(JSON.stringify(summary) + '\n');
    return Promise.resolve({ status: passed ? ('passed' as const) : ('failed' as const) });
  }
}
