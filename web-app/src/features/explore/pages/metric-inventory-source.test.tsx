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

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useMetricLabelSuggestions } from '../controller/use-metric-label-suggestions';
import { MetricInventorySource } from './metric-inventory-source';

vi.mock('../controller/use-metric-label-suggestions', () => ({ useMetricLabelSuggestions: vi.fn() }));

describe('reported source location', () => {
  it('keeps the repository and revision attached to the chosen file and line', () => {
    const sha = 'a'.repeat(40);
    const values: Record<string, string> = {
      code_file_path: 'src/counter.ts',
      code_line_number: '81',
      vcs_repository_url_full: 'https://github.com/metrics/queue.git',
      vcs_ref_head_revision: sha
    };
    const scopes: Record<string, string | undefined> = {};
    vi.mocked(useMetricLabelSuggestions).mockImplementation((query, _window, label) => {
      if (label && query) scopes[label] = query.metricFilter;
      return { state: 'ready', items: label && query ? [values[label]!] : [], truncated: false };
    });
    render(
      <MetricInventorySource
        query={{ signal: 'metrics', query: 'queue', timeRange: 'last-30m' }}
        window={{ from: 1, to: 51 }}
      />
    );
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      `https://github.com/metrics/queue/blob/${sha}/src/counter.ts#L81`
    );
    expect(scopes.code_file_path).toBeUndefined();
    expect(scopes.code_line_number).toContain('code_file_path');
    expect(scopes.vcs_repository_url_full).toContain('code_line_number');
    expect(scopes.vcs_ref_head_revision).toContain('vcs_repository_url_full');
  });
});
