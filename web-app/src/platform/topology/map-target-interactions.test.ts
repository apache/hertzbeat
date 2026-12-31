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

import { describe, expect, it, vi } from 'vitest';

import { targetInteractions } from './map-target-interactions';

type Token = Parameters<typeof targetInteractions>[0];

const token = {
  colorSuccess: 'success',
  colorWarning: 'warning',
  colorError: 'error',
  colorInfo: 'info',
  colorTextQuaternary: 'quaternary',
  colorTextTertiary: 'tertiary'
} as Token;

function interactions() {
  return targetInteractions(token, undefined, undefined, vi.fn(), vi.fn(), new Set());
}

describe('map target status presentation', () => {
  it('uses the runtime-health palette for node status', () => {
    const { color } = interactions();
    expect(color('node', 'healthy', 'runtime-health')).toBe('success');
    expect(color('node', 'degraded', 'runtime-health')).toBe('warning');
    expect(color('node', 'critical', 'runtime-health')).toBe('error');
    expect(color('node', 'paused', 'runtime-health')).toBe('info');
    expect(color('node', 'unknown', 'runtime-health')).toBe('quaternary');
  });

  it('keeps historical monitor warning distinct from degraded while retaining edge semantics', () => {
    const { color } = interactions();
    expect(color('node', 'warning', 'runtime-health')).toBe('warning');
    expect(color('node', 'error', 'graph-status')).toBe('error');
    expect(color('edge', 'warning', 'graph-status')).toBe('warning');
    expect(color('edge', 'error', 'graph-status')).toBe('error');
  });

  it('preserves the node name and adds a health description for assistive technology', () => {
    const { targetProps } = interactions();
    const props = targetProps('node', 'service:checkout', 'checkout-api', 'Degraded');
    expect(props.role).toBe('button');
    expect(props.tabIndex).toBe(0);
    expect(props['aria-label']).toBe('checkout-api');
    expect(props['aria-description']).toBe('Degraded');
  });
});
