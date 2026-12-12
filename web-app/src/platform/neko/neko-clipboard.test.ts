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
import { afterEach, expect, it, vi } from 'vitest';
import { NekoClient } from '@m1k1o/neko';

afterEach(() => vi.restoreAllMocks());

function clipboard() {
  const client = new NekoClient();
  let now = 100;
  vi.spyOn(Date, 'now').mockImplementation(() => now++);
  // Exercise the real clipboard acknowledgment without a browser clipboard or network connection.
  const receive = (text: string) => {
    Reflect.get(client, 'onMessage').call(client, 'clipboard/updated', { text });
  };
  const send = vi.spyOn(client, 'send').mockImplementation((event, payload) => {
    if (event === 'clipboard/set') queueMicrotask(() => receive((payload as { text: string }).text));
  });
  return { client, receive, send };
}

it('sends a new explicit paste after the prior clipboard acknowledgment', async () => {
  const { client, send } = clipboard();
  await client.preparePaste('synthetic-user');
  await client.preparePaste('Synthetic-Password!');
  expect(send.mock.calls).toEqual([
    ['clipboard/set', { text: 'synthetic-user' }],
    ['clipboard/set', { text: 'Synthetic-Password!' }]
  ]);
  expect(client.state.control.clipboard?.text).toBe('Synthetic-Password!');
});

it('keeps a newer remote copy when the local clipboard text has not changed', async () => {
  const { client, receive, send } = clipboard();
  await client.preparePaste('synthetic-local');
  receive('synthetic-remote-copy');
  await client.preparePaste('synthetic-local');
  expect(send).toHaveBeenCalledTimes(1);
  expect(client.state.control.clipboard?.text).toBe('synthetic-remote-copy');
});

it('does not replace the remote clipboard with empty or already synchronized text', async () => {
  const { client, receive, send } = clipboard();
  receive('synthetic-remote-copy');
  await client.preparePaste('');
  await client.preparePaste('synthetic-remote-copy');
  expect(send).not.toHaveBeenCalled();
});
