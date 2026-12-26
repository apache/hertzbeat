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

import { expect, it } from 'vitest';
import { captureLogFinding, logFindingPath, readFindingQuery } from './log-finding';
import { parseExploreQuery } from './explore-url-model';

const query = {
  signal: 'logs',
  timeRange: 'last-30m',
  source: 'self',
  query: 'checkout',
  searchSyntax: 'structured-v1',
  hideNoise: true,
  serviceNamespace: 'shop',
  pageIndex: 2
} as const;
const window = { from: 1700000000000, to: 1700000060000 };

it('retains the applied source, filters and absolute window on a query finding', () => {
  const cell = captureLogFinding(query, window, 'Asia/Shanghai', 'Checkout')!;
  expect(cell.query).toMatchObject({
    source: 'self',
    query: 'checkout',
    serviceNamespace: 'shop',
    hideNoise: true,
    start: window.from,
    end: window.to,
    timeZone: 'Asia/Shanghai'
  });
  expect(parseExploreQuery(new URLSearchParams(logFindingPath(cell).split('?')[1]))).toMatchObject({
    source: 'self',
    hideNoise: true
  });
});
it('requires a valid historical scope before offering a return path', () => {
  expect(captureLogFinding(query, undefined, 'UTC', 'Checkout')).toBeUndefined();
  expect(captureLogFinding({ ...query, live: true }, window, 'UTC', 'Live')).toBeUndefined();
  const captured = captureLogFinding(query, window, 'UTC', 'Checkout')!;
  expect(readFindingQuery({ ...captured.query, returnTo: '/explore' })).toBeUndefined();
  expect(readFindingQuery({ ...captured.query, source: 'another' })).toBeUndefined();
  expect(readFindingQuery({ ...captured.query, end: window.from })).toBeUndefined();
});
