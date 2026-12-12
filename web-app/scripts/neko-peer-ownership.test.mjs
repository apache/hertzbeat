/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import test from 'node:test';
import './neko-keyboard-uppercase.test.mjs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { WebRTCTransport } from '@m1k1o/neko';

async function fixture(t) {
  const dom = new JSDOM('<div id="viewer"></div>');
  const saved = Object.fromEntries(
    ['window', 'document', 'RTCPeerConnection'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  );
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  const peers = [];
  const peerStates = [];
  class Peer {
    signalingState = 'stable';
    connectionState = 'new';
    iceConnectionState = 'new';
    remoteDescription = null;
    localDescription = null;
    closed = false;
    constructor() {
      peers.push(this);
    }
    async setRemoteDescription(value) {
      this.remoteDescription = value;
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'synthetic' };
    }
    async setLocalDescription(value) {
      this.localDescription = value;
    }
    async addIceCandidate() {}
    close() {
      this.closed = true;
    }
  }
  globalThis.RTCPeerConnection = Peer;
  const listeners = new Map(),
    sent = [];
  const transport = new WebRTCTransport();
  transport.attach(dom.window.document.getElementById('viewer'));
  transport.on('peer.state', value => peerStates.push(value));
  t.after(() => {
    transport.close();
    dom.window.close();
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await transport.connect({
    on: (event, callback) => {
      listeners.set(event, callback);
      return () => listeners.delete(event);
    },
    send: (event, payload) => sent.push({ event, payload })
  });
  const provide = async () => {
    listeners.get('signal/provide')({ sdp: 'synthetic' });
    await new Promise(setImmediate);
  };
  await provide();
  const old = peers[0];
  await provide();
  const current = peers[1];
  assert.equal(old.closed, true);
  return { transport, old, current, sent, peerStates };
}
test('a retired peer cannot replace the current video stream', async t => {
  const { transport, old, current } = await fixture(t);
  const stream = {};
  current.ontrack({ track: { kind: 'video' }, streams: [stream], receiver: {} });
  old.ontrack({ track: { kind: 'video' }, streams: [{}], receiver: {} });
  assert.equal(transport.element.srcObject, stream);
});
test('a retired peer cannot bind its data channel as current input', async t => {
  const { transport, old, current } = await fixture(t);
  const sends = [];
  const channel = name => ({ readyState: 'open', send: () => sends.push(name) });
  current.ondatachannel({ channel: channel('current') });
  old.ondatachannel({ channel: channel('retired') });
  transport.input.move(1, 2);
  assert.deepEqual(sends, ['current']);
});
test('a retired peer cannot emit ICE candidates into the current session', async t => {
  const { old, current, sent } = await fixture(t);
  const event = { candidate: { toJSON: () => ({ candidate: 'synthetic' }) } };
  current.onicecandidate(event);
  const count = sent.filter(item => item.event === 'signal/candidate').length;
  assert.equal(count, 1);
  old.onicecandidate(event);
  assert.equal(sent.filter(item => item.event === 'signal/candidate').length, count);
});

test('public peer states identify creation and retirement without signaling payloads', async t => {
  const { transport, current, peerStates } = await fixture(t);
  assert.deepEqual(
    peerStates.map(({ generation, kind }) => [generation, kind]),
    [
      [1, 'created'],
      [1, 'closed'],
      [2, 'created']
    ]
  );
  current.iceConnectionState = 'checking';
  current.oniceconnectionstatechange();
  current.signalingState = 'have-remote-offer';
  current.onsignalingstatechange();
  current.connectionState = 'connecting';
  current.onconnectionstatechange();
  const last = peerStates.at(-1);
  assert.deepEqual(last, {
    generation: 2,
    kind: 'changed',
    connectionState: 'connecting',
    iceConnectionState: 'checking',
    signalingState: 'have-remote-offer'
  });
  transport.close();
  assert.deepEqual(peerStates.at(-1), { ...last, kind: 'closed' });
  for (const sample of peerStates)
    assert.deepEqual(
      Object.keys(sample).sort(),
      ['generation', 'kind', 'connectionState', 'iceConnectionState', 'signalingState'].sort()
    );
});
test('retired peer state callbacks do not contaminate current generation', async t => {
  const { old, peerStates } = await fixture(t);
  const count = peerStates.length;
  old.connectionState = 'failed';
  old.iceConnectionState = 'failed';
  old.signalingState = 'closed';
  old.onconnectionstatechange();
  old.oniceconnectionstatechange();
  old.onsignalingstatechange();
  assert.equal(peerStates.length, count);
});
test('public diagnostics reject unknown state values and cannot break signaling', async t => {
  const { transport, current, peerStates } = await fixture(t);
  const count = peerStates.length;
  current.iceConnectionState = 'not-an-enum';
  current.oniceconnectionstatechange();
  assert.equal(peerStates.length, count);
  current.iceConnectionState = 'connected';
  transport.on('peer.state', () => {
    throw new Error('diagnostic subscriber failure');
  });
  current.connectionState = 'connected';
  assert.doesNotThrow(() => current.onconnectionstatechange());
  assert.doesNotThrow(() => transport.close());
  assert.equal(current.closed, true);
});

test('retirement snapshot is final even when close invokes state callbacks synchronously', async t => {
  const { transport, current, peerStates } = await fixture(t);
  current.close = () => {
    current.connectionState = 'closed';
    current.iceConnectionState = 'closed';
    current.signalingState = 'closed';
    current.onconnectionstatechange();
    current.oniceconnectionstatechange();
    current.onsignalingstatechange();
  };
  const count = peerStates.length;
  transport.close();
  assert.deepEqual(
    peerStates.slice(count).map(sample => sample.kind),
    ['closed']
  );
});

test('a state observer may close without reviving a retired peer or recursing', async t => {
  const { transport, current, peerStates } = await fixture(t);
  const timers = t.mock.method(globalThis.window, 'setTimeout');
  const statuses = [];
  transport.on('state', state => statuses.push(state.status));
  transport.on('peer.state', () => transport.close());
  current.connectionState = 'failed';
  current.onconnectionstatechange();
  assert.equal(statuses.at(-1), 'disconnected');
  assert.equal(timers.mock.callCount(), 0);
  assert.equal(peerStates.filter(sample => sample.generation === 2 && sample.kind === 'closed').length, 1);
});
