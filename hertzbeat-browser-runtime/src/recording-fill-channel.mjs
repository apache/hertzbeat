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
const failures = new Set(['RECORDING_FILL_FORM_UNAVAILABLE', 'RECORDING_FILL_NOT_EMPTY',
  'RECORDING_FILL_UNAVAILABLE', 'RECORDING_FILL_UNCONFIRMED', 'RECORDING_FILL_STALE']);
const fields = new Set(['id', 'type', 'deadline', 'origin', 'loginMode', 'frameId', 'leaseId',
  'usernameLabel', 'passwordLabel', 'submitLabel']);

/** Only this private Collector exchange can release a bound account into a recording. */
export async function recordingFillCommand(command, workspace, { read, send, admit }) {
  const envelope = { kind: 'recordingFill', id: command.id };
  let requested = false;
  let denied = false;
  try {
    if (Object.keys(command).some(key => !fields.has(key)) || !admit()) throw new Error('RECORDING_FILL_UNAVAILABLE');
    await workspace.fillRecordingCredential(command, async ({ origin, frameOrigin }) => {
      if (requested || origin !== new URL(command.origin).origin || origin !== frameOrigin) {
        throw new Error('RECORDING_FILL_UNAVAILABLE');
      }
      requested = true;
      send({ kind: 'recordingCredential', id: command.id, origin, frameOrigin });
      const material = await read();
      if (material?.id !== command.id || Object.keys(material).length !== 3
          || ![material.username, material.password].every(value => typeof value === 'string' && value.length > 0 && value.length <= 500)) {
        denied = true;
        throw new Error('RECORDING_FILL_UNAVAILABLE');
      }
      return { username: material.username, password: material.password };
    });
    if (!requested || denied) throw new Error('RECORDING_FILL_UNAVAILABLE');
    send({ ...envelope, filled: true });
  } catch (failure) {
    const error = denied ? 'RECORDING_FILL_UNAVAILABLE' : failures.has(failure?.message) ? failure.message
      : requested ? 'RECORDING_FILL_UNCONFIRMED' : 'RECORDING_FILL_UNAVAILABLE';
    send({ ...envelope, error });
  }
}
