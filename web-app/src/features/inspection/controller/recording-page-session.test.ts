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
import { expect, it, vi } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import type {
  RecordingPageCommand,
  RecordingPageFrame,
  RecordingPageReply,
  RecordingPageState
} from '../model/recording-page-protocol';
import { RecordingPageSession } from './recording-page-session';

const frame: RecordingPageFrame = {
  id: 'document-one',
  image: 'eA==',
  width: 800,
  height: 600,
  sequence: 83,
  leaseId: '44444444-4444-4444-8444-444444444444',
  interactive: true
};
const read = (inputSequence: number) => ({ frame, inputSequence });

function setup(command: ReturnType<typeof vi.fn<RecordingPageCommand>>) {
  const publish = vi.fn<(value: RecordingPageState) => void>();
  const session = new RecordingPageSession(command, publish, () => true);
  return { session, publish };
}

it('drops unconfirmed and queued input on a lost receipt and resumes only from a fresh input cursor', async () => {
  const command = vi
    .fn<RecordingPageCommand>()
    .mockResolvedValueOnce(read(6))
    .mockRejectedValueOnce(new ApiMessageError('Failed to fetch', { cause: new TypeError('offline') }))
    .mockResolvedValueOnce(read(7))
    .mockResolvedValueOnce({ inputSequence: 8 });
  const { session, publish } = setup(command);
  session.view();
  await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'live' })));
  session.send(frame, [
    { type: 'text', text: 'First' },
    { type: 'key', key: 'Enter' }
  ]);
  session.send(frame, [{ type: 'key', key: 'Delete' }]);
  await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'error' })));
  session.view();
  await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'live' })));
  session.send(frame, [{ type: 'text', text: 'Next' }]);
  await vi.waitFor(() => expect(command).toHaveBeenCalledTimes(4));
  expect(command.mock.calls.map(([v]) => (v.action === 'view' ? v.action : v.interaction))).toEqual([
    'view',
    { type: 'text', text: 'First', leaseId: frame.leaseId, sequence: 7 },
    'view',
    { type: 'text', text: 'Next', leaseId: frame.leaseId, sequence: 8 }
  ]);
  session.close();
});

it('requires a view cursor and never enables input from video sequence alone', async () => {
  const command = vi.fn<RecordingPageCommand>().mockResolvedValue({ frame });
  const { session, publish } = setup(command);
  session.view();
  await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'error' })));
  session.send(frame, [{ type: 'key', key: 'Enter' }]);
  expect(command).toHaveBeenCalledTimes(1);
  session.close();
});

it.each(['document', 'lease', 'hidden', 'closed'])(
  'discards input queued behind a view when the %s changes',
  async change => {
    let finish!: (value: RecordingPageReply) => void;
    const command = vi
      .fn<RecordingPageCommand>()
      .mockResolvedValueOnce(read(6))
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve;
          })
      );
    const { session, publish } = setup(command);
    session.view();
    await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
    session.view();
    await vi.waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    session.send(frame, [{ type: 'key', key: 'Enter' }]);
    if (change === 'hidden') session.suspend();
    if (change === 'closed') session.close();
    const next = { ...frame };
    if (change === 'document') next.id = 'document-two';
    if (change === 'lease') next.leaseId = '55555555-5555-4555-8555-555555555555';
    finish({ frame: next, inputSequence: 6 });
    await session.control('stop', () => Promise.resolve(undefined));
    expect(command).toHaveBeenCalledTimes(2);
    session.close();
  }
);

it('services a semantic snapshot behind a slow live view and fences queued inputs on an authentication transition', async () => {
  let finish!: (value: RecordingPageReply) => void;
  const command = vi
    .fn<RecordingPageCommand>()
    .mockResolvedValueOnce(read(6))
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
  const { session, publish } = setup(command);
  session.view();
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  session.view();
  await vi.waitFor(() => expect(command).toHaveBeenCalledTimes(2));
  const capture = vi.fn(() => Promise.resolve({ authentication: { state: 'pending' as const, fields: [] } }));
  const scheduled = session.control('frame', capture);
  session.send(frame, [{ type: 'text', text: 'Late' }]);
  finish(read(6));
  await scheduled;
  await session.control('stop', () => Promise.resolve(undefined));
  expect(capture).toHaveBeenCalledOnce();
  expect(command).toHaveBeenCalledTimes(2);
  session.close();
});

it('picks at the leased page input cursor and drops a late receipt after suspension', async () => {
  let finish!: (value: RecordingPageReply) => void;
  const target = { selector: '#receipt', text: 'Payment accepted' };
  const command = vi
    .fn<RecordingPageCommand>()
    .mockResolvedValueOnce(read(7))
    .mockResolvedValueOnce({ inputSequence: 8, assertionTarget: target })
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
  const { session, publish } = setup(command);
  session.view();
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  const point = { x: 27, y: 48 };
  expect(await session.pick(frame, point)).toEqual(target);
  expect(command.mock.calls[1]![0]).toEqual({
    action: 'interact',
    frameId: frame.id,
    interaction: { type: 'pickAssertion', ...point, leaseId: frame.leaseId, sequence: 8 }
  });
  const pending = session.pick(frame, point);
  await vi.waitFor(() => expect(command).toHaveBeenCalledTimes(3));
  session.suspend();
  finish({ inputSequence: 9, assertionTarget: target });
  expect(await pending).toBeUndefined();
  session.close();
});

it.each(['document', 'lease', 'capability', 'writer', 'closed'])(
  'rejects a queued credential operation when its %s changes',
  async change => {
    const live = { ...frame, credentialFillSupported: true };
    let finish!: (value: RecordingPageReply) => void;
    let held = true;
    const command = vi
      .fn<RecordingPageCommand>()
      .mockResolvedValueOnce({ frame: live, inputSequence: 4 })
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve;
          })
      );
    const session = new RecordingPageSession(command, vi.fn(), () => held);
    session.view();
    await vi.waitFor(() => expect(command).toHaveBeenCalledOnce());
    session.view();
    await vi.waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    const write = vi.fn(async () => {});
    const pending = session.credential(live, write);
    if (change === 'closed') session.close();
    if (change === 'writer') held = false;
    finish({
      frame: {
        ...live,
        id: change === 'document' ? 'different' : live.id,
        leaseId: change === 'lease' ? '55555555-5555-4555-8555-555555555555' : live.leaseId,
        credentialFillSupported: change !== 'capability'
      },
      inputSequence: 4
    });
    await expect(pending).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    session.close();
  }
);

it('serializes a credential write after the checkpoint, refuses duplicates and drops a late receipt', async () => {
  const live = { ...frame, credentialFillSupported: true };
  const command = vi.fn<RecordingPageCommand>().mockResolvedValue({ frame: live, inputSequence: 3 });
  const { session, publish } = setup(command);
  session.view();
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  let resolveCheckpoint!: () => void;
  let revision = 2;
  const checkpoint = session.control('frame', async () => {
    await new Promise<void>(resolve => {
      resolveCheckpoint = resolve;
    });
    revision++;
    return { steps: [] };
  });
  let finish!: () => void;
  const write = vi.fn(async () => {
    expect(revision).toBe(3);
    await new Promise<void>(resolve => {
      finish = resolve;
    });
  });
  const pending = session.credential(live, write);
  await expect(session.credential(live, write)).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
  resolveCheckpoint();
  await checkpoint;
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
  session.send(live, [{ type: 'key', key: 'Enter' }]);
  session.close();
  finish();
  await expect(pending).rejects.toThrow();
  expect(command).toHaveBeenCalledOnce();
});

it('keeps the operator Stop queued behind a fill without forwarding extra page input', async () => {
  const live = { ...frame, credentialFillSupported: true };
  const command = vi.fn<RecordingPageCommand>().mockResolvedValue({ frame: live, inputSequence: 3 });
  const { session, publish } = setup(command);
  session.view();
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  let finish!: () => void;
  const filling = session.credential(
    live,
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      })
  );
  session.send(live, [{ type: 'key', key: 'Enter' }]);
  const stop = vi.fn(() => Promise.resolve({ steps: [] }));
  const stopped = session.control('stop', stop);
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  expect(stop).not.toHaveBeenCalled();
  finish();
  await filling;
  await stopped;
  expect(stop).toHaveBeenCalledOnce();
  expect(command).toHaveBeenCalledOnce();
  session.close();
});
