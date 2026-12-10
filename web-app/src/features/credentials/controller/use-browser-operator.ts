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
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import {
  browserOperatorBinding,
  cancelBrowserSession,
  finishBrowserSession,
  operatorCommand
} from '../api/browser-session-api';
import type { BrowserOperatorState, OperatorInput } from '../model/browser-session-contract';
import { credentialError } from '../model/credential-contract';

type View = Pick<BrowserOperatorState, 'frame' | 'busy'> & {
  ended?: string | undefined;
  frameError?: string | undefined;
  waitingForFrameSince?: number | undefined;
  actionError?: string | undefined;
};
const initialView: View = { frame: {}, busy: false };
const navigationTimeoutMs = 15_000;

function closed(code: string, failure: unknown) {
  return (
    code === 'OPERATOR_NOT_FOUND' ||
    code === 'OPERATOR_CLOSED' ||
    (failure instanceof ApiMessageError && failure.status === 410)
  );
}
function accessDenied(failure: unknown) {
  return failure instanceof ApiMessageError && (failure.status === 401 || failure.status === 403);
}

class OperatorAttempt {
  private active = true;
  private view = initialView;
  private tail = Promise.resolve();
  private pending = 0;
  private inputGeneration = 0;

  constructor(
    private readonly id: string,
    private readonly publish: (view: View) => void
  ) {}

  private get live() {
    return this.active && !this.view.ended;
  }

  private update(change: Partial<View>) {
    if (!this.active) return;
    this.view = { ...this.view, ...change };
    this.publish(this.view);
  }

  dispose() {
    this.active = false;
    this.view = initialView;
  }

  end(code: string) {
    if (this.live) this.update({ ended: code, frame: {}, busy: false });
  }

  send(input: OperatorInput): Promise<boolean> {
    if (!this.live || this.view.busy || this.pending >= 24 || (input.type === 'frame' && this.pending > 0)) {
      return Promise.resolve(false);
    }
    this.pending++;
    const generation = this.inputGeneration;
    const command = this.tail.then(() => {
      if (input.type !== 'frame' && generation !== this.inputGeneration) return false;
      return this.execute(input);
    });
    this.tail = command.then(() => {
      this.pending--;
    });
    return command;
  }

  private async execute(input: OperatorInput) {
    if (!this.live) return false;
    try {
      const reply = await operatorCommand(this.id, input);
      if (!this.live) return false;
      if (input.type === 'frame') return this.receiveFrame(reply);
      if (reply.image || reply.desktop) this.receiveFrame(reply);
      return true;
    } catch (failure) {
      if (this.live) this.commandFailed(input, failure);
      return false;
    }
  }

  private receiveFrame(frame: BrowserOperatorState['frame']) {
    if (this.view.frame.image && (!frame.image || frame.origin !== this.view.frame.origin)) this.inputGeneration++;
    if (!frame.desktop && (!frame.image || !frame.origin)) return this.waitForFrame();
    this.update({ frame, frameError: undefined, waitingForFrameSince: undefined });
    return !this.view.busy;
  }

  private waitForFrame() {
    const now = Date.now();
    const since = this.view.waitingForFrameSince ?? now;
    const timedOut = now - since >= navigationTimeoutMs;
    this.update({
      frame: {},
      waitingForFrameSince: timedOut ? undefined : since,
      frameError: timedOut ? 'OPERATOR_UNAVAILABLE' : undefined
    });
    return false;
  }

  private initialFrameUnavailable(input: OperatorInput, failure: unknown) {
    return (
      input.type === 'frame' &&
      !this.view.frame.image &&
      !this.view.frame.desktop &&
      !browserOperatorBinding(this.id)?.desktopOnly &&
      failure instanceof ApiMessageError &&
      failure.message === 'OPERATOR_UNAVAILABLE' &&
      !accessDenied(failure) &&
      failure.status !== 409
    );
  }

  private commandFailed(input: OperatorInput, failure: unknown) {
    // Following input may depend on a click or key having focused a particular field.
    if (input.type !== 'frame' || accessDenied(failure)) this.inputGeneration++;
    const code = credentialError(failure);
    if (closed(code, failure)) return this.end(code);
    if (this.initialFrameUnavailable(input, failure)) return this.waitForFrame();
    const change: Partial<View> =
      input.type === 'frame' ? { frameError: code, waitingForFrameSince: undefined } : { actionError: code };
    if (accessDenied(failure) || browserOperatorBinding(this.id)?.desktopOnly) {
      if (this.view.frame.image) change.frame = {};
      change.waitingForFrameSince = undefined;
    }
    this.update(change);
  }

  async settle(finish: boolean, close: () => void) {
    if (!this.active || this.view.busy) return;
    if (this.view.ended) {
      if (!finish) {
        this.dispose();
        void cancelBrowserSession(this.id).catch(() => {});
        close();
      }
      return;
    }
    this.update({ busy: true, actionError: undefined });
    try {
      await this.tail;
      if (!this.live) return;
      if (finish) await this.finish();
      else await cancelBrowserSession(this.id);
      if (this.live) {
        this.dispose();
        close();
      }
    } catch (failure) {
      if (this.live) this.settleFailed(finish, failure, close);
    } finally {
      this.update({ busy: false });
    }
  }

  private finish() {
    const binding = browserOperatorBinding(this.id);
    if (binding && Date.now() >= binding.expiresAt) throw new Error('OPERATOR_NOT_FOUND');
    return finishBrowserSession(this.id);
  }

  private settleFailed(finish: boolean, failure: unknown, close: () => void) {
    const code = credentialError(failure);
    if (closed(code, failure)) {
      if (finish) this.end(code);
      else close();
    } else if (accessDenied(failure)) this.update({ actionError: code, frame: {}, waitingForFrameSince: undefined });
    else this.update({ actionError: code });
  }
}

export function useBrowserOperator(id: string, close: () => void): BrowserOperatorState {
  const [view, setView] = useState(initialView);
  const current = useRef<OperatorAttempt>();
  useLayoutEffect(() => {
    const attempt = new OperatorAttempt(id, setView);
    current.current = attempt;
    const expiresAt = browserOperatorBinding(id)?.expiresAt;
    const expiry =
      expiresAt === undefined
        ? undefined
        : window.setTimeout(() => attempt.end('OPERATOR_NOT_FOUND'), Math.max(0, expiresAt - Date.now()));
    const first = window.setTimeout(() => void attempt.send({ type: 'frame' }), 0);
    return () => {
      attempt.dispose();
      current.current = undefined;
      window.clearTimeout(expiry);
      window.clearTimeout(first);
    };
  }, [id]);
  const polling = !view.ended && (Boolean(view.frame.image) || view.waitingForFrameSince !== undefined);
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => void current.current?.send({ type: 'frame' }), 1000);
    return () => window.clearInterval(timer);
  }, [polling]);
  const send = (input: OperatorInput) => current.current?.send(input) ?? Promise.resolve(false);
  return {
    frame: view.frame,
    ended: Boolean(view.ended),
    busy: view.busy,
    error: view.ended ?? view.actionError ?? view.frameError,
    send,
    refresh: () => send({ type: 'frame' }),
    complete: () => current.current?.settle(true, close) ?? Promise.resolve(),
    cancel: () => current.current?.settle(false, close) ?? Promise.resolve()
  };
}
