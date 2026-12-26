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
import { metricFilePermalink, parseMetricUsage } from './metric-catalog-usage';

describe('metric catalog usage', () => {
  const page = {
    items: [{ key: 'orders', title: 'Checkout', locations: ['/spec/panels/orders'] }],
    nextAfter: 28,
    incomplete: false
  };
  it('opens the reviewed dashboard and rule editor identities', () => {
    expect(parseMetricUsage(page, 'dashboards', 0).items[0]?.href).toBe('/observability/dashboards?dashboard=orders');
    expect(parseMetricUsage({ ...page, items: [{ ...page.items[0], key: '4' }] }, 'alerts', 0).items[0]?.href).toBe(
      '/alerts/rules/4/edit'
    );
    expect(() => parseMetricUsage(page, 'alerts', 0)).toThrow();
    expect(() => parseMetricUsage(page, 'dashboards', 28)).toThrow();
  });
  it('links only repository-relative reported files at a specific revision', () => {
    const sha = 'f'.repeat(40);
    expect(metricFilePermalink('src/a b.ts', '42', 'https://github.com/example/app.git', sha)).toBe(
      `https://github.com/example/app/blob/${sha}/src/a%20b.ts#L42`
    );
    expect(metricFilePermalink('src/a', '1', 'https://gitlab.com/team/app', sha)).toContain('/-/blob/');
    for (const file of ['/app/a', '../a', 'src/../a', 'C:\\App\\a'])
      expect(metricFilePermalink(file, '1', 'https://github.com/team/app', sha)).toBeUndefined();
    expect(metricFilePermalink('a', '2', 'https://github.com/team/app/blob/main', sha)).toBeUndefined();
    expect(metricFilePermalink('a', undefined, 'https://github.com/team/app', 'main')).toBeUndefined();
    expect(metricFilePermalink('a', '2', 'https://gitlab.com.example/team/app', sha)).toBeUndefined();
  });
});
