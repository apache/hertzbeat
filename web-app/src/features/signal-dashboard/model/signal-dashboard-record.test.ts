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
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import { readSignalDashboard, SIGNAL_DASHBOARD_VERSION, signalDashboardRecordSchema } from './signal-dashboard-record';

const current = {
  dashboardKey: fixture.metadata.name,
  title: fixture.spec.display.name,
  version: SIGNAL_DASHBOARD_VERSION,
  document: fixture,
  revision: 0
};

it('reads the supported document with its original revision', () => {
  expect(readSignalDashboard(current)).toMatchObject({ kind: 'document', original: current, document: fixture });
});

it.each([
  { document: null, version: 'v1', layout: '[]', widgets: '[]' },
  { document: null, version: 'v1', layout: '[]', widgets: '[{"draftKey":"private"}]' },
  { document: undefined },
  { document: { kind: 'Unknown' } },
  { version: 'future' },
  { dashboardKey: 'mismatch' }
])('rejects unsupported dashboard content without altering it %j', patch => {
  const original = { ...current, ...patch };
  const snapshot = structuredClone(original);
  expect(readSignalDashboard(original)).toEqual({ kind: 'unavailable', original, reason: 'unsupportedDocument' });
  expect(original).toEqual(snapshot);
});

it.each(['layout', 'widgets', 'variables', 'panelMap'])('rejects a second content source in %s', field => {
  const mixed = { ...current, [field]: '[]' };
  expect(signalDashboardRecordSchema.safeParse(mixed).success).toBe(false);
  expect(readSignalDashboard(mixed).kind).toBe('unavailable');
});
