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
import { safeEntityReturnTo } from './entity-view-model';
import { entityRoutePaths } from '@/shared/navigation/app-paths';

const path = '/explore?signal=logs&timeRange=last-30m&start=1000&end=2000&logRecordUid=event-7&timeZone=UTC';
it('preserves a selected log and exact window as the destination after inspecting a resource', () => {
  expect(safeEntityReturnTo(path)).toBe(path);
});
it.each([
  path.replace('event-7', ''),
  path.replace('end=2000', 'end=800'),
  path.replace('signal=logs', 'signal=traces'),
  path + '&logRecordUid=other',
  '//example.invalid' + path,
  'https://example.invalid' + path,
  path + '#other'
])('does not follow an invalid or ambiguous log return path %s', value => {
  expect(safeEntityReturnTo(value)).toBe(entityRoutePaths.list);
});
