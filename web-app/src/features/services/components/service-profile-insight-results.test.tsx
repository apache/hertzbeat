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

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ServiceProfileInsights } from '../model/service-profile-insights';
import { ServiceProfileInsightResults } from './service-profile-insight-results';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, values: Record<string, string> = {}) => [key, ...Object.values(values)].join(' ')
  })
}));

afterEach(cleanup);

const cpu = 'process_cpu:cpu:nanoseconds:cpu:nanoseconds';
const mutex = 'mutex:delay:nanoseconds:contentions:count';
const data: ServiceProfileInsights = {
  start: 1000,
  end: 2000,
  coverage: { cpu: 'MEASURED', mutex: 'PARTIAL' },
  findings: [
    {
      kind: 'REGEX_COMPILATION',
      frame: 'regexp.Compile',
      profileType: cpu,
      current: { weightNs: 500_000_000, totalNs: 1_890_000_000, samples: 50, totalSamples: 189 },
      baseline: { weightNs: 0, totalNs: 1_290_000_000, samples: 0, totalSamples: 129 }
    },
    {
      kind: 'LOCK_CONTENTION',
      frame: 'sync.(*Mutex).Unlock',
      profileType: mutex,
      current: { weightNs: 6_833_743_150, totalNs: 7_000_000_000, samples: 461, totalSamples: 600 },
      baseline: null
    }
  ]
};

it('shows inclusive weight shares, native counts and the measured same-frame baseline', () => {
  render(<ServiceProfileInsightResults data={data} openProfile={vi.fn()} />);
  const [regex, lock] = screen.getAllByRole('listitem');
  expect(regex).toHaveTextContent('services.profileInsights.cpuMeasurement 500 ms 26.46% 50 189');
  expect(regex).toHaveTextContent('services.profileInsights.baseline');
  expect(regex).toHaveTextContent('services.profileInsights.cpuMeasurement 0 ms 0% 0 129');
  expect(lock).toHaveTextContent('services.profileInsights.mutexMeasurement 6.834 sec 97.62% 461 600');
  expect(lock).not.toHaveTextContent('services.profileInsights.cpuMeasurement');
  expect(lock).not.toHaveTextContent('services.profileInsights.baseline');
  expect(screen.getByText('services.profileInsights.states.PARTIAL')).toBeVisible();
});

it('hands the exact native type and symbol to the profiling entry for each action', () => {
  const openProfile = vi.fn();
  render(<ServiceProfileInsightResults data={data} openProfile={openProfile} />);
  for (const row of data.findings) {
    const button = screen.getByRole('button', { name: 'services.profileInsights.openFrame ' + row.frame });
    expect(within(button).getByText(row.frame)).toBeVisible();
    fireEvent.click(button);
    expect(openProfile).toHaveBeenLastCalledWith(row.profileType, row.frame);
  }
});

it('limits a no-hotspot conclusion to the measured family and clears stale actions on replacement', () => {
  const view = render(<ServiceProfileInsightResults data={data} openProfile={vi.fn()} />);
  const empty: ServiceProfileInsights = { ...data, coverage: { cpu: 'MEASURED', mutex: 'LOW_SUPPORT' }, findings: [] };
  view.rerender(<ServiceProfileInsightResults data={empty} openProfile={vi.fn()} />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('services.profileInsights.measuredNone')).toBeVisible();
  expect(screen.getByText('services.profileInsights.states.LOW_SUPPORT')).toBeVisible();
  const sparse: ServiceProfileInsights = { ...empty, coverage: { cpu: 'UNSUPPORTED', mutex: 'NO_DATA' } };
  view.rerender(<ServiceProfileInsightResults data={sparse} openProfile={vi.fn()} />);
  expect(screen.queryByText('services.profileInsights.measuredNone')).toBeNull();
  expect(screen.getByText('services.profileInsights.states.UNSUPPORTED')).toBeVisible();
  expect(screen.getByText('services.profileInsights.states.NO_DATA')).toBeVisible();
});
