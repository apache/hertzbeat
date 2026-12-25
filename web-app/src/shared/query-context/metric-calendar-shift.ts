/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { normalizeInvestigationTimeZone } from './query-context-model';

export type MetricCalendarShift = { amount: number; unit: 'd' | 'w' | 'mo'; timeZone: string };

const calendarArguments = /^\s*,\s*"-(\d+)(d|w|mo)"\s*,\s*"(UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)"\s*\)/u;

export function readMetricCalendarShift(input: string) {
  const match = calendarArguments.exec(input);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const timeZone = normalizeInvestigationTimeZone(match[3]);
  if (!Number.isSafeInteger(amount) || amount < 1 || !timeZone) return undefined;
  const shift: MetricCalendarShift = { amount, unit: match[2] as MetricCalendarShift['unit'], timeZone };
  return { shift, length: match[0].length };
}
