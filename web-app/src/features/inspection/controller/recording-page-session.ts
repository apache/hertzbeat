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
import { ApiMessageError } from '@/core/http/api-message';
import { recordingPageFailure, recordingPageUnsupported } from '../api/recording-page-api';
import type {
  RecordingPageCommand,
  RecordingPageFrame,
  RecordingPageInput,
  RecordingPageInteraction,
  RecordingPageReply,
  RecordingPageState
} from '../model/recording-page-protocol';
import type { WorkspaceAction, WorkspaceReply } from '../model/browser-workspace';

export class RecordingPageSession {
  private lifetime = new AbortController();
  private state: RecordingPageState = { status: 'connecting' };
  private generation = 0;
  private lastView = 0;
  private inputSequence = 0;
  private observed = false;
  private retry = true;
  private pending = 0;
  private controlPending = false;
  private credentialPending = false;
  private snapshotPending = false;
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly command: RecordingPageCommand,
    private readonly publish: (state: RecordingPageState) => void,
    private readonly permitted: () => boolean
  ) {}

  close() {
    this.lifetime.abort();
  }

  suspend() {
    this.generation++;
    if (this.state.status === 'live') this.update({ status: 'connecting' });
  }

  view(manual = false) {
    if (this.pending || this.state.status === 'unsupported' || !(manual || this.retry) || !this.available()) return;
    const revision = this.generation;
    void this.enqueue(async () => {
      if (!this.available() || revision !== this.generation) return;
      try {
        const reply = await this.command({ action: 'view' }, this.lifetime.signal);
        if (this.available() && revision === this.generation) this.acceptView(reply);
      } catch (error) {
        if (revision === this.generation) this.failed(error, true);
      }
    });
  }

  private acceptView({ frame, selection, inputSequence, error }: RecordingPageReply) {
    if (error || !frame || typeof inputSequence !== 'number')
      throw new ApiMessageError(error ?? 'WORKSPACE_FRAME_UNAVAILABLE');
    if (!this.sameSurface(frame) || inputSequence !== this.inputSequence) this.generation++;
    this.inputSequence = inputSequence;
    this.lastView = Date.now();
    this.observed = true;
    this.retry = true;
    this.update({ status: 'live', frame, selection });
  }

  send(frame: RecordingPageFrame, inputs: readonly RecordingPageInput[]) {
    void this.interact(frame, inputs);
  }

  pick(frame: RecordingPageFrame, point: { x: number; y: number }) {
    return this.interact(frame, [{ type: 'pickAssertion', ...point }]);
  }

  async credential(frame: RecordingPageFrame, task: () => Promise<void>) {
    const generation = this.generation;
    const current = () =>
      this.currentFrame(frame, generation) &&
      this.state.status === 'live' &&
      this.state.frame.credentialFillSupported === true;
    if (this.controlPending || this.credentialPending || !current()) throw new Error('inspection.recorder.fill.STALE');
    this.credentialPending = true;
    try {
      await this.enqueue(async () => {
        if (!current()) throw new Error('inspection.recorder.fill.STALE');
        await task();
        if (!current()) throw new Error('inspection.recorder.fill.STALE');
      });
    } finally {
      this.credentialPending = false;
    }
  }

  private currentFrame(frame: RecordingPageFrame, generation: number) {
    return (
      this.available() &&
      generation === this.generation &&
      this.sameSurface(frame) &&
      Date.now() - this.lastView < 14000
    );
  }

  private async interact(frame: RecordingPageFrame, inputs: readonly RecordingPageInteraction[]) {
    const revision = this.generation;
    const current = () => this.currentFrame(frame, revision);
    if (this.controlPending || this.credentialPending || !current()) return;
    return this.enqueue(async () => {
      try {
        for (const input of inputs) {
          if (!current()) return;
          const sequence = this.inputSequence + 1;
          const reply = await this.command(
            {
              action: 'interact',
              frameId: frame.id,
              interaction: { ...input, leaseId: frame.leaseId, sequence }
            },
            this.lifetime.signal
          );
          if (!current()) {
            if (revision === this.generation) this.suspend();
            return;
          }
          this.acceptInput(sequence, reply, input.type === 'pickAssertion');
          if (input.type === 'pickAssertion') return reply.assertionTarget ?? undefined;
        }
      } catch (error) {
        if (revision !== this.generation) return;
        if (unsupportedPick(inputs[0], error)) this.suspend();
        else this.failed(error);
      }
    });
  }

  private acceptInput(sequence: number, { inputSequence, selection, error }: RecordingPageReply, picking: boolean) {
    if (error || (typeof inputSequence === 'number' && inputSequence !== sequence))
      throw new ApiMessageError(error ?? 'WORKSPACE_INPUT_SEQUENCE');
    this.inputSequence = sequence;
    if (!picking && this.state.status === 'live' && selection !== this.state.selection)
      this.update({ ...this.state, selection });
  }

  control(action: WorkspaceAction, task: () => Promise<WorkspaceReply | undefined>) {
    // A Stop submitted immediately after typing must wait for those input receipts.
    if (this.controlPending || (action === 'frame' && this.snapshotPending)) return Promise.resolve(undefined);
    const exclusive = action !== 'frame';
    if (exclusive) this.controlPending = true;
    else this.snapshotPending = true;
    return this.enqueue(async () => {
      try {
        if (this.lifetime.signal.aborted) return;
        const reply = await task();
        if (changesPageControl(action, reply)) this.suspend();
        return reply;
      } finally {
        if (exclusive) this.controlPending = false;
        else this.snapshotPending = false;
      }
    });
  }

  private enqueue<T>(task: () => Promise<T>) {
    this.pending++;
    const result = this.tail.then(task);
    const finished = () => {
      this.pending--;
    };
    this.tail = result.then(finished, finished);
    return result;
  }

  private available() {
    return !this.lifetime.signal.aborted && this.permitted();
  }

  private sameSurface(frame: RecordingPageFrame) {
    if (this.state.status !== 'live') return false;
    const current = this.state.frame;
    return (
      current.id === frame.id &&
      current.leaseId === frame.leaseId &&
      current.width === frame.width &&
      current.height === frame.height
    );
  }

  private update(next: RecordingPageState) {
    this.state = next;
    if (!this.lifetime.signal.aborted) this.publish(next);
  }

  private failed(error: unknown, probing = false) {
    if (this.lifetime.signal.aborted) return;
    this.generation++;
    if (probing && !this.observed && recordingPageUnsupported(error)) {
      this.update({ status: 'unsupported' });
      return;
    }
    const { code, retry } = recordingPageFailure(error);
    this.retry = retry;
    this.update({ status: 'error', error: code });
  }
}

function unsupportedPick(input: RecordingPageInteraction | undefined, error: unknown) {
  return (
    input?.type === 'pickAssertion' && error instanceof ApiMessageError && error.message === 'INVALID_WORKSPACE_COMMAND'
  );
}

function changesPageControl(action: WorkspaceAction, reply: WorkspaceReply | undefined) {
  return (
    !reply ||
    !!(reply.error || reply.recordingError || reply.desktop || reply.authentication) ||
    ['take', 'release', 'resume'].includes(action)
  );
}
