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
import { beforeEach, expect, it, vi } from 'vitest';
import { writeWorkflow } from './workflow-editor-write';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
const api = vi.hoisted(() => ({
  save: vi.fn(),
  publish: vi.fn(),
  schedule: vi.fn(),
  preview: vi.fn(),
  execute: vi.fn()
}));
vi.mock('../api/workflow-api', () => ({
  saveWorkflow: api.save,
  publishWorkflow: api.publish,
  executeWorkflow: api.execute
}));
vi.mock('../api/schedule-api', () => ({
  applySchedule: api.schedule,
  previewScheduleAuthorization: api.preview,
  loadSchedule: () => Promise.resolve({ configuration: { version: 0 } })
}));
const saved = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Draft',
  draftVersion: 2,
  publishedVersion: 0,
  definitionJson: JSON.stringify({ graph: { defaultInputs: {} } })
};
const recovery = { createCheckpoint: vi.fn(), prepared: vi.fn(), clear: vi.fn(), unresolved: () => false };
beforeEach(() => {
  vi.clearAllMocks();
  api.save.mockResolvedValue(saved);
  api.publish.mockResolvedValue({ reference: `${saved.id}@2`, version: 2 });
});
function canvas() {
  const value = createDefaultPlanWorkflow();
  const ready = value.nodes.find(node => node.type === 'pageReady')!;
  ready.data = { ...ready.data, readyText: 'Loaded' };
  return value;
}
it.each(['publish', 'run', 'schedule'] as const)(
  'saves before explicit future review and does not %s when declined',
  async mode => {
    const acknowledged = vi.fn();
    const future = vi.fn(() => {
      expect(acknowledged).toHaveBeenCalledWith(saved);
      return Promise.resolve(false);
    });
    const result = await writeWorkflow(
      mode,
      'Draft',
      canvas(),
      undefined,
      acknowledged,
      undefined,
      undefined,
      recovery,
      { future, start: vi.fn(), isCurrent: () => true }
    );
    expect(future).toHaveBeenCalledWith(saved);
    expect(result.saved).toEqual(saved);
    expect(api.publish).not.toHaveBeenCalled();
    expect(api.execute).not.toHaveBeenCalled();
    expect(api.schedule).not.toHaveBeenCalled();
  }
);
it('ordinary draft save never promotes session permissions or performs a future policy write', async () => {
  const future = vi.fn();
  await writeWorkflow('save', 'Draft', canvas(), undefined, vi.fn(), undefined, undefined, recovery, {
    future,
    start: vi.fn(),
    isCurrent: () => true
  });
  expect(future).not.toHaveBeenCalled();
  expect(api.publish).not.toHaveBeenCalled();
});

it('stops the write continuation when the actor changes during draft save', async () => {
  let finish!: (value: typeof saved) => void;
  let current = true;
  api.save.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );
  const future = vi.fn();
  const acknowledged = vi.fn();
  const operation = writeWorkflow('run', 'Draft', canvas(), undefined, acknowledged, undefined, undefined, recovery, {
    future,
    start: vi.fn(),
    isCurrent: () => current
  });
  current = false;
  finish(saved);
  await expect(operation).rejects.toThrow('BROWSER_TARGET_REVIEW_STALE');
  expect(acknowledged).not.toHaveBeenCalled();
  expect(future).not.toHaveBeenCalled();
  expect(api.publish).not.toHaveBeenCalled();
});

it.each(['run', 'schedule'] as const)('does not %s when the actor changes during publication', async mode => {
  let finish!: (value: { reference: string; version: number }) => void;
  let current = true;
  api.publish.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );
  const operation = writeWorkflow(mode, 'Draft', canvas(), undefined, vi.fn(), undefined, undefined, recovery, {
    future: vi.fn().mockResolvedValue(true),
    start: vi.fn(),
    isCurrent: () => current
  });
  await vi.waitFor(() => expect(api.publish).toHaveBeenCalled());
  current = false;
  finish({ reference: `${saved.id}@2`, version: 2 });
  await expect(operation).rejects.toThrow('BROWSER_TARGET_REVIEW_STALE');
  expect(api.execute).not.toHaveBeenCalled();
  expect(api.schedule).not.toHaveBeenCalled();
});

it.each(['publish', 'run', 'schedule'] as const)(
  'retains the acknowledged draft when future review fails before %s',
  async mode => {
    const acknowledged = vi.fn();
    const failure = new Error('BROWSER_TARGET_POLICY_CONFLICT');
    await expect(
      writeWorkflow(mode, 'Draft', canvas(), undefined, acknowledged, undefined, undefined, recovery, {
        future: vi.fn().mockRejectedValue(failure),
        start: vi.fn(),
        isCurrent: () => true
      })
    ).rejects.toBe(failure);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(acknowledged).toHaveBeenCalledExactlyOnceWith(saved);
    expect(api.publish).not.toHaveBeenCalled();
    expect(api.execute).not.toHaveBeenCalled();
    expect(api.schedule).not.toHaveBeenCalled();
  }
);

it('does not continue a saved draft after the actor changes during future review', async () => {
  let finish!: (value: boolean) => void;
  let current = true;
  const acknowledged = vi.fn();
  const future = vi.fn(
    () =>
      new Promise<boolean>(resolve => {
        finish = resolve;
      })
  );
  const operation = writeWorkflow('run', 'Draft', canvas(), undefined, acknowledged, undefined, undefined, recovery, {
    future,
    start: vi.fn(),
    isCurrent: () => current
  });
  await vi.waitFor(() => expect(future).toHaveBeenCalledWith(saved));
  current = false;
  finish(true);
  await expect(operation).rejects.toThrow('BROWSER_TARGET_REVIEW_STALE');
  expect(acknowledged).toHaveBeenCalledExactlyOnceWith(saved);
  expect(api.publish).not.toHaveBeenCalled();
  expect(api.execute).not.toHaveBeenCalled();
});

it('does not preview or apply a schedule when fixed-version publication fails', async () => {
  api.publish.mockRejectedValueOnce(new Error('MODEL_PROFILE_UNAVAILABLE'));
  await expect(
    writeWorkflow('schedule', 'Draft', canvas(), undefined, vi.fn(), undefined, undefined, recovery, {
      future: () => Promise.resolve(true),
      start: vi.fn(),
      isCurrent: () => true
    })
  ).rejects.toThrow('MODEL_PROFILE_UNAVAILABLE');
  expect(api.preview).not.toHaveBeenCalled();
  expect(api.schedule).not.toHaveBeenCalled();
});
