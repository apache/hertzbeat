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

import { describe, expect, it } from 'vitest';
import { parseServiceLogInsights } from './service-log-insights';

const window = { from: 1000, to: 2000 };
const row = {
  kind: 'ERROR_RATE',
  dimension: 'service.version',
  value: 'v2',
  cohort: { logs: 24, errors: 12 },
  comparison: { logs: 30, errors: 1 },
  logRecordUid: 'application-12',
  seenAt: 2000
};
const ready = {
  start: 1000,
  end: 2000,
  status: 'READY',
  logs: 60,
  classifiedLogs: 54,
  errors: 13,
  comparableGroups: 2,
  totalFindings: 1,
  findings: [row]
};

describe('service log insights', () => {
  it('retains the classified population and a real record on the inclusive boundary', () => {
    expect(parseServiceLogInsights(ready, window)).toEqual(ready);
  });

  it('preserves missing severity and an independently measured zero', () => {
    const base = {
      ...ready,
      status: 'INSUFFICIENT_DATA',
      errors: null,
      classifiedLogs: 0,
      comparableGroups: 0,
      totalFindings: 0,
      findings: []
    };
    expect(parseServiceLogInsights(base, window)).toEqual(base);
    const measured = { ...ready, errors: 0, totalFindings: 0, findings: [] };
    expect(parseServiceLogInsights(measured, window)).toEqual(measured);
  });

  it('keeps a supported outlier whose sample could not be uniquely identified', () => {
    const unresolved = { ...ready, status: 'INSUFFICIENT_DATA', findings: [] };
    expect(parseServiceLogInsights(unresolved, window)).toEqual(unresolved);
  });

  it('rejects contradictory populations, unsupported record links and stale evidence', () => {
    for (const invalid of [
      { ...ready, start: 999 },
      { ...ready, status: 'NO_DATA' },
      { ...ready, errors: null },
      { ...ready, classifiedLogs: 53 },
      { ...ready, errors: 12 },
      { ...ready, findings: [{ ...row, seenAt: 2001 }] },
      { ...ready, findings: [{ ...row, logRecordUid: '' }] },
      { ...ready, findings: [{ ...row, cohort: { logs: 24, errors: 0 } }] }
    ])
      expect(() => parseServiceLogInsights(invalid, window)).toThrow();
  });
});
