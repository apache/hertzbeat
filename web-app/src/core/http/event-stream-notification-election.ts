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

// Plain HTTP LAN origins have BroadcastChannel but cannot use Web Locks.
// A short election resolves simultaneous joins. Heartbeats cover an owner
// disappearing without pagehide and tolerate Chromium's hidden-tab timer throttling.
const electionMs = 250;
const heartbeatMs = 20_000;
const lostOwnerMs = 90_000;

type Subscription = { close: () => void };

function listenForPeers(channel: BroadcastChannel, id: string, receive: (kind: string, other: string) => void) {
  const listener = ({ data }: MessageEvent<unknown>) => {
    if (typeof data !== 'string' || data.length > 42) return;
    const match = /^(candidate|owner|left)\/([0-9a-f]{32})$/.exec(data);
    if (match && match[2] !== id) receive(match[1]!, match[2]!);
  };
  channel.addEventListener('message', listener);
  return () => channel.removeEventListener('message', listener);
}

export function electNotificationOwner(channel: BroadcastChannel, open: () => Subscription | undefined): Subscription {
  const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
  let leader: string | undefined;
  let source: Subscription | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let closed = false;

  const send = (kind: 'candidate' | 'owner' | 'left') => channel.postMessage(kind + '/' + id);
  const heartbeat = () => {
    send('owner');
    timer = setTimeout(heartbeat, heartbeatMs);
  };
  const compete = () => {
    clearTimeout(timer);
    leader = id;
    send('candidate');
    timer = setTimeout(() => {
      source = open();
      if (source) {
        heartbeat();
      } else {
        leader = undefined;
        send('left');
        timer = setTimeout(compete, lostOwnerMs);
      }
    }, electionMs);
  };
  const follow = (other: string) => {
    clearTimeout(timer);
    source?.close();
    source = undefined;
    leader = other;
    timer = setTimeout(compete, lostOwnerMs);
  };
  const unlisten = listenForPeers(channel, id, (kind, other) => {
    if (kind === 'left') {
      if (leader === other) compete();
    } else if (kind === 'owner') {
      if (source && id < other) send('owner');
      else follow(other);
    } else if (source) send('owner');
    else if (leader === id) {
      if (id < other) send('candidate');
      else follow(other);
    }
  });
  compete();
  return {
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      unlisten();
      source?.close();
      if (leader === id) send('left');
    }
  };
}
