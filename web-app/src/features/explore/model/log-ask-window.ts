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

import type { LogAskWindow } from './log-ask';
import type { ExploreQueryPatch } from './explore-query-patch';

export type LogAskTimePatch = Pick<ExploreQueryPatch, 'timeRange' | 'start' | 'end'>;

export function logAskWindowPatch(value: LogAskWindow, relativeEnd?: number): LogAskTimePatch {
  const timeRange = value.preset;
  if (relativeEnd === value.end) return { timeRange, start: undefined, end: undefined };
  return { timeRange, start: value.start, end: value.end };
}
