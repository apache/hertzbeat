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
import fixture from './fixtures/supported-dashboard.json';
import { parseHertzBeatDashboardDocument } from './hertzbeat-dashboard-document';

const action = {
  type: 'webhook',
  name: 'Report',
  batchMode: 'individual',
  method: 'POST',
  url: 'https://example.invalid/report',
  contentType: 'text',
  bodyTemplate: '{{zone}}'
};
function configured(id: 'jvm' | 'logs' | 'traces' | 'trace', value: object = action) {
  const doc = structuredClone(fixture);
  const plugin = doc.spec.panels[id].spec.plugin;
  if (id === 'jvm') Object.assign(plugin, { kind: 'Table', spec: { density: 'compact' } });
  Object.assign(plugin.spec, { selection: { enabled: true }, actions: { enabled: true, actionsList: [value] } });
  return doc;
}
it.each(['jvm', 'logs', 'traces'] as const)('preserves selection and individual actions for %s', id => {
  const doc = configured(id);
  expect(parseHertzBeatDashboardDocument(doc)).toEqual(doc);
});
it.each([
  { method: 'CONNECT' },
  { url: 'file:///tmp/no' },
  { batchMode: 'batch' },
  { headers: { 'X-Bad:': 'x' } },
  { authorization: 'x' }
])('rejects a row action outside the server contract %o', extra => {
  expect(() => parseHertzBeatDashboardDocument(configured('logs', { ...action, ...extra }))).toThrow();
});
it('keeps actions out of non-table panels', () => {
  expect(() => parseHertzBeatDashboardDocument(configured('trace'))).toThrow();
});
