/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { recordingFillCommand } from './recording-fill-channel.mjs';

const command = { type: 'recordingFill', id: 'request', origin: 'https://example.com:443' };
const origins = { origin: 'https://example.com', frameOrigin: 'https://example.com' };

test('uses a private release and returns only a fill receipt', async () => {
  const sent = [];
  const user = { username: 'sample-user', password: 'sample-pass' };
  const workspace = { async fillRecordingCredential(_, release) { assert.deepEqual(await release(origins), user); } };
  await recordingFillCommand(command, workspace, {
    admit: () => true, read: async () => ({ id: command.id, ...user }), send: message => sent.push(message),
  });
  assert.deepEqual(sent, [{ kind: 'recordingCredential', id: command.id, ...origins },
    { kind: 'recordingFill', id: command.id, filled: true }]);
});

test('rejects a different frame or a denied release without disclosing worker errors', async () => {
  for (const frameOrigin of ['https://other.example', origins.origin]) {
    const sent = [];
    const workspace = { async fillRecordingCredential(_, release) { await release({ ...origins, frameOrigin }); } };
    await recordingFillCommand(command, workspace, {
      admit: () => true, read: async () => ({ id: command.id, denied: true }), send: message => sent.push(message),
    });
    assert.equal(sent.length, frameOrigin === origins.origin ? 2 : 1);
    assert.deepEqual(sent.at(-1), { kind: 'recordingFill', id: command.id, error: 'RECORDING_FILL_UNAVAILABLE' });
  }
});
