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

import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useWorkflowArtifact } from './use-workflow-artifact';
const load = vi.hoisted(() => vi.fn());
vi.mock('../api/workflow-api', () => ({ loadWorkflowArtifact: load }));
describe('authenticated report preview', () => {
  it('provides HTML as sandboxed document content instead of a blob navigation', async () => {
    const html = '<!doctype html><h1>Inspection report</h1>';
    load.mockResolvedValue({ text: () => Promise.resolve(html) });
    const { result } = renderHook(() => useWorkflowArtifact('run', 'report.html'));
    await waitFor(() => expect(result.current.html).toBe(html));
    expect(result.current.url).toBeUndefined();
    expect(load).toHaveBeenCalledWith('run', 'report.html');
  });
});
