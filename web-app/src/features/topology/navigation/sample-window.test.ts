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

import { expect, it } from 'vitest';
import { sampleWindow } from './sample-window';

it('opens the real historical sample within both the map and Explore limits', () => {
  const day = 86_400_000;
  const window = { from: 2 * day, to: 32 * day };
  for (const time of [window.from, window.from + day / 4, 15 * day, window.to - 1]) {
    const sample = sampleWindow(window, time);
    expect(sample.to - sample.from).toBe(day);
    expect(sample.from).toBeGreaterThanOrEqual(window.from);
    expect(sample.to).toBeLessThanOrEqual(window.to);
    expect(time).toBeGreaterThanOrEqual(sample.from);
    expect(time).toBeLessThan(sample.to);
  }
  const short = { from: 1, to: 600 };
  expect(sampleWindow(short, 99)).toBe(short);
  expect(sampleWindow({ from: 500, to: 900 }, 493)).toEqual({ from: 493, to: 900 });
});

it('keeps a sample at or after the map end inside the exclusive Trace window', () => {
  const from = 1_796_274_000_000;
  const to = from + 45;
  const day = 86_400_000;
  expect(sampleWindow({ from, to }, to)).toEqual({ from, to: to + 1 });
  expect(sampleWindow({ from: to - day, to }, to)).toEqual({ from: to + 1 - day, to: to + 1 });
  expect(sampleWindow({ from: to - 2 * day, to }, to + 12)).toEqual({ from: to + 13 - day, to: to + 13 });
});
