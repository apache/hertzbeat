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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { anonymousSession } from '../auth/session-contract';
import { openShellMuteRereads, shareShellNotifications, shellNotificationScope } from './event-stream-notifications';

class Channel extends EventTarget {
  static ports: Channel[] = [];
  static messages: unknown[] = [];
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  disconnected = false;

  constructor(readonly name: string) {
    super();
    Channel.ports.push(this);
  }

  postMessage(data: unknown) {
    Channel.messages.push(data);
    if (this.disconnected) return;
    for (const peer of Channel.ports.filter(peer => peer !== this && peer.name === this.name)) {
      void Promise.resolve().then(() => {
        if (peer.disconnected) return;
        const event = new MessageEvent('message', { data });
        peer.onmessage?.(event);
        peer.dispatchEvent(event);
      });
    }
  }

  close() {
    this.disconnected = true;
  }
}

const subscriptions: { close: () => void }[] = [];
const session = {
  authenticated: true,
  workspaceId: 'local',
  username: 'operator',
  roles: ['ADMIN', 'USER'],
  expiresAt: null
};

function tab(scope = shellNotificationScope(session), topic: 'alerts' | 'monitor-imports' = 'alerts') {
  const reread = vi.fn();
  const closeSource = vi.fn();
  const subscribe = vi.fn<(notify: () => void) => { close: () => void }>(() => ({ close: closeSource }));
  const shared = shareShellNotifications(scope, topic, subscribe, reread);
  subscriptions.push(shared);
  return { reread, subscribe, closeSource, close: shared.close, port: Channel.ports.at(-1)! };
}

describe('shell notification ownership', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Channel.ports = [];
    Channel.messages = [];
    vi.stubGlobal('BroadcastChannel', Channel);
    vi.stubGlobal('navigator', {});
  });
  afterEach(() => {
    for (const subscription of subscriptions.splice(0)) subscription.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('keeps the session identity across renewal and separates workspaces, users, roles and topics', async () => {
    const scope = shellNotificationScope(session);
    expect(shellNotificationScope({ ...session, roles: ['USER', 'ADMIN'], expiresAt: '2026-12-20T12:00:00Z' })).toBe(
      scope
    );
    expect(shellNotificationScope(anonymousSession)).toBeUndefined();
    expect(shellNotificationScope(undefined)).toBeUndefined();
    const first = tab(scope);
    await vi.advanceTimersByTimeAsync(300);
    const follower = tab(scope);
    const other = [
      tab(shellNotificationScope({ ...session, workspaceId: 'other' })),
      tab(shellNotificationScope({ ...session, username: 'other' })),
      tab(shellNotificationScope({ ...session, roles: ['GUEST'] })),
      tab(scope, 'monitor-imports')
    ];
    await vi.advanceTimersByTimeAsync(300);
    expect(follower.subscribe).not.toHaveBeenCalled();
    for (const peer of other) expect(peer.subscribe).toHaveBeenCalledOnce();
    const notify = first.subscribe.mock.calls[0]![0];
    for (const peer of [first, follower, ...other]) peer.reread.mockClear();
    const sender = new Channel(first.port.name);
    sender.postMessage({ status: 'firing', id: 7 });
    await vi.advanceTimersByTimeAsync(0);
    expect(follower.reread).not.toHaveBeenCalled();
    Channel.messages = [];
    notify();
    await vi.advanceTimersByTimeAsync(0);
    expect(Channel.messages).toEqual(['reread']);
    expect(follower.reread).toHaveBeenCalledOnce();
    for (const peer of [first, ...other]) expect(peer.reread).not.toHaveBeenCalled();
    first.close();
    notify();
    await vi.advanceTimersByTimeAsync(300);
    expect(follower.subscribe).toHaveBeenCalledOnce();
    expect(follower.reread).toHaveBeenCalledOnce();
  });

  it('converges simultaneous plain HTTP candidates and recovers after a lost owner heartbeat', async () => {
    const tabs = [tab(), tab(), tab()];
    await vi.advanceTimersByTimeAsync(300);
    const owners = tabs.filter(peer => peer.subscribe.mock.calls.length);
    expect(owners).toHaveLength(1);
    const lost = owners[0]!;
    lost.port.disconnected = true;
    const healthy = tabs.filter(peer => peer !== lost);
    await vi.advanceTimersByTimeAsync(89_000);
    expect(healthy.every(peer => !peer.subscribe.mock.calls.length)).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(healthy.filter(peer => peer.subscribe.mock.calls.length)).toHaveLength(1);
    lost.port.disconnected = false;
    await vi.advanceTimersByTimeAsync(21_000);
    expect(tabs.filter(peer => peer.subscribe.mock.calls.length > peer.closeSource.mock.calls.length)).toHaveLength(1);
  });

  it('lets a healthy candidate take over immediately when the first plain HTTP subscriber throws', async () => {
    let candidate = 0;
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint32Array) => bytes.fill(++candidate) });
    vi.stubGlobal('reportError', vi.fn());
    const broken = shareShellNotifications(
      'same',
      'alerts',
      () => {
        throw new Error('unavailable');
      },
      vi.fn()
    );
    subscriptions.push(broken);
    const healthy = tab('same');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(healthy.subscribe).toHaveBeenCalledOnce();
    expect(globalThis.reportError).toHaveBeenCalledOnce();
  });

  it('retires on pagehide and reopens only active subscriptions on pageshow', async () => {
    const first = tab();
    const retired = tab();
    retired.close();
    await vi.advanceTimersByTimeAsync(300);
    expect(first.subscribe).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('pageshow'));
    await vi.advanceTimersByTimeAsync(300);
    expect(first.closeSource).toHaveBeenCalledOnce();
    expect(first.subscribe).toHaveBeenCalledTimes(2);
    expect(retired.subscribe).not.toHaveBeenCalled();
  });

  it('sends only scope-bound mute rereads, including a write that settles after its sender left', async () => {
    const same = vi.fn(),
      other = vi.fn();
    const sender = openShellMuteRereads('a', vi.fn())!;
    const peer = openShellMuteRereads('a', same)!;
    const isolated = openShellMuteRereads('b', other)!;
    subscriptions.push(sender, peer, isolated);
    sender.close();
    sender.notify();
    await vi.advanceTimersByTimeAsync(0);
    expect(Channel.messages).toEqual(['reread']);
    expect(same).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
    peer.close();
    sender.notify();
    await vi.advanceTimersByTimeAsync(0);
    expect(same).toHaveBeenCalledOnce();
  });

  it('keeps independent native subscriptions when messaging is unavailable', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const open = vi.fn(() => ({ close: vi.fn() }));
    const local = shareShellNotifications('session', 'alerts', open, vi.fn());
    expect(open).toHaveBeenCalledOnce();
    local.close();
    expect(open.mock.results[0]!.value.close).toHaveBeenCalledOnce();
  });
});
