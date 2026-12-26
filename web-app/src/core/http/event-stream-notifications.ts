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

import type { UiSession } from '../auth/session-contract';
import { electNotificationOwner } from './event-stream-notification-election';

type Subscription = { close: () => void };
type Subscribe = (notifyPeers: () => void) => Subscription;
type Topic = 'alerts' | 'monitor-imports';

export function shellNotificationScope(session: UiSession | undefined) {
  if (!session?.authenticated || !session.workspaceId || !session.username) return undefined;
  // Cookie renewal preserves this application's session identity boundary.
  return JSON.stringify([session.workspaceId, session.username, [...session.roles].sort()]);
}

function openChannel(name: string) {
  try {
    return new BroadcastChannel(name);
  } catch {
    return undefined;
  }
}

/** A completed mute write invalidates each tab's own authenticated mute read, including hidden tabs. */
export function openShellMuteRereads(scope: string | undefined, reread: () => void) {
  if (!scope) return undefined;
  const name = 'hertzbeat-shell-alert-mute-' + scope;
  let channel = openChannel(name);
  if (channel)
    channel.onmessage = event => {
      if (channel && event.data === 'reread') reread();
    };
  const visible = () => {
    if (document.visibilityState === 'visible') reread();
  };
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) reread();
  };
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('pageshow', restored);
  window.addEventListener('online', reread);
  return {
    notify() {
      // An issued write can settle after its tab unmounted. Notify only its original scope.
      const sender = channel ?? openChannel(name);
      postReread(sender);
      if (!channel) sender?.close();
    },
    close() {
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('online', reread);
      if (channel) channel.onmessage = null;
      channel?.close();
      channel = undefined;
    }
  };
}

/** Only an invalidation crosses documents. Each reader uses its own authenticated canonical API. */
export function shareShellNotifications(
  scope: string | undefined,
  topic: Topic,
  subscribe: Subscribe,
  reread: () => void
): Subscription {
  const local = () => subscribe(() => undefined);
  if (!scope || typeof BroadcastChannel === 'undefined') return local();

  let current: Subscription | undefined;
  const start = () => {
    current ??= join(scope, topic, subscribe, reread);
  };
  const stop = () => {
    current?.close();
    current = undefined;
  };
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', start);
  start();
  return {
    close() {
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('pageshow', start);
      stop();
    }
  };
}

function postReread(channel: BroadcastChannel | undefined) {
  try {
    channel?.postMessage('reread');
  } catch {
    // A discarded document may already have closed its message port.
  }
}

function join(scope: string, topic: Topic, subscribe: Subscribe, reread: () => void): Subscription {
  const name = 'hertzbeat-shell-' + topic + '-' + scope;
  const channel = openChannel(name);
  if (!channel) return subscribe(() => undefined);
  const lifetime = new AbortController();
  let source: Subscription | undefined;
  let election: Subscription | undefined;
  const done = new Promise<void>(resolve => lifetime.signal.addEventListener('abort', () => resolve(), { once: true }));
  channel.onmessage = event => {
    if (!lifetime.signal.aborted && !source && event.data === 'reread') reread();
  };
  reread();
  function open() {
    if (lifetime.signal.aborted) return undefined;
    let owned = true;
    try {
      const connection = subscribe(() => {
        if (owned) postReread(channel);
      });
      source = {
        close() {
          if (!owned) return;
          owned = false;
          source = undefined;
          connection.close();
        }
      };
      return source;
    } catch (cause) {
      owned = false;
      // A failing consumer must release its claim so a healthy tab can take over.
      globalThis.reportError?.(cause);
      return undefined;
    }
  }
  const elect = () => {
    if (!lifetime.signal.aborted) election = electNotificationOwner(channel, open);
  };
  if (navigator.locks && globalThis.crypto?.subtle) {
    void lockName(name)
      .then(key =>
        navigator.locks.request(key, { signal: lifetime.signal }, async () => {
          if (open()) await done;
        })
      )
      .catch(elect);
  } else {
    elect();
  }
  return {
    close() {
      lifetime.abort();
      election?.close();
      source?.close();
      channel.close();
    }
  };
}

async function lockName(scope: string) {
  // Web Lock names are enumerable and must not expose session identities.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
  return 'hertzbeat-shell-' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
