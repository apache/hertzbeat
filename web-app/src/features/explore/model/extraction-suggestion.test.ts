/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { sampleSelection, suggestExtraction, type SampleRange } from './extraction-suggestion';

function chosen(sample: string, part: string, last = false): SampleRange {
  const start = last ? sample.lastIndexOf(part) : sample.indexOf(part);
  return { start, end: start + part.length };
}
function extracted(sample: string, ranges: SampleRange[], other = sample) {
  const suggestion = suggestExtraction(sample, ranges);
  expect(suggestion).toBeDefined();
  return new RegExp(suggestion!.pattern, 'u').exec(other)?.groups;
}
describe('sample range extraction', () => {
  it('uses the selected occurrence with independently changing neighbours and exact Unicode offsets', () => {
    const a = 'client=🧭Zu\u0308rich first=207 target=207';
    const b = 'client=🌍Lyon first=201 target=206';
    const ranges = [chosen(a, '207', true), chosen(a, '🧭Zu\u0308rich')];
    expect(extracted(a, ranges)).toEqual({ client: '🧭Zu\u0308rich', target: '207' });
    expect(extracted(a, ranges, b)).toEqual({ client: '🌍Lyon', target: '206' });
    expect(extracted('id=2 id=2', [{ start: 8, end: 9 }], 'id=75 id=19')).toEqual({ id: '19' });
  });
  it('binds comma-separated keys and selected resource paths to their own slots', () => {
    const sample = 'left=201,right=201';
    expect(extracted(sample, [chosen(sample, '201', true)], 'left=502,right=204')).toEqual({ right: '204' });
    const access = '127.0.0.1 GET /api/v1/orders 207';
    expect(extracted(access, [chosen(access, 'orders')], '10.1.2.3 POST /api/v2/items 206')).toEqual({
      resource: 'items'
    });
  });
  it('keeps the indicated position when neighbouring version or ID segments change', () => {
    const sample = 'request=old-42-42 host=10.1.2.3';
    const other = 'request=new-71-83 host=192.0.2.9';
    expect(extracted(sample, [chosen(sample, '42', true)], other)).toEqual({ request: '83' });
    expect(extracted(sample, [chosen(sample, '3', true)], other)).toEqual({ host: '9' });
  });
  it('suggests the named fields of both documented sample formats', () => {
    expect(extracted('country=Brazil duration=123ms path=/index.html status=200 OK', [])).toEqual({
      country: 'Brazil',
      duration: '123',
      path: '/index.html',
      status: '200 OK'
    });
    const access = '10.0.0.14 GET /api/v1/orders 503';
    expect(extracted(access, [], '127.0.0.1 POST /api/v2/shipments 201')).toEqual({
      ip: '127.0.0.1',
      method: 'POST',
      resource: 'shipments',
      status: '201'
    });
  });
  it('keeps partial-token context literal, including regex syntax, and translates DOM newline offsets', () => {
    const a = 'ctx=[a.+]🧭[z]';
    expect(extracted(a, [chosen(a, '🧭')], 'ctx=[a.+]🌍[z]')).toEqual({ ctx: '🌍' });
    expect(extracted(a, [chosen(a, '🧭')], 'ctx=[aXX]🌍[z]')).toBeUndefined();
    expect(sampleSelection('x\r\n🧭y', 2, 4)).toEqual({ start: 3, end: 5 });
  });
  it('rejects empty, split, overlapping, over-budget and ambiguous ranges', () => {
    for (const r of [
      [{ start: 1, end: 1 }],
      [{ start: 2, end: 3 }],
      [{ start: -1, end: 1 }],
      [{ start: 0, end: 99 }],
      [
        { start: 0, end: 3 },
        { start: 1, end: 4 }
      ],
      [{ start: 3, end: 4 }]
    ])
      expect(suggestExtraction('x🧭 y', r)).toBeUndefined();
    expect(suggestExtraction('   ', [])).toBeUndefined();
    expect(
      suggestExtraction('abc', [
        { start: 0, end: 1 },
        { start: 1, end: 2 }
      ])
    ).toBeUndefined();
    expect(suggestExtraction('x'.repeat(16385), [])).toBeUndefined();
    expect(suggestExtraction('x'.repeat(270) + '🧭', [{ start: 270, end: 272 }])).toBeUndefined();
  });
});
