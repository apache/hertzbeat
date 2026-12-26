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

import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { senderArchitecture } from '../telemetry-platform';

export function environment(key: string) {
  const value = process.env['HB_RELEASE_' + key];
  if (!value) throw new Error('Missing HB_RELEASE_' + key);
  return value;
}

export function localPort(name: string) {
  const port = environment(name + '_PORT');
  if (!/^[1-9][0-9]{3,4}$/.test(port) || Number(port) > 65535) throw new Error('Invalid ' + name + ' port');
  return Number(port);
}

export function platformName() {
  const target = senderArchitecture();
  if (environment('ARCH') !== target) throw new Error('Select a native Linux runner matching HB_RELEASE_ARCH');
  return target;
}

export function requireSandbox() {
  platformName();
  if (
    process.platform !== 'linux' ||
    process.getuid?.() === 0 ||
    process.env.HB_RELEASE_DISPOSABLE !== '1' ||
    Object.values(networkInterfaces()).some(group => group?.some(entry => !entry.internal))
  )
    throw new Error('Run as a non-root user on a disposable Linux host in a loopback-only network namespace.');
}

export function evidenceRoot() {
  const run = environment('RUN');
  if (!/^[a-z0-9-]{1,80}$/.test(run)) throw new Error('Invalid release run name');
  return resolve('.tmp', 'release', run);
}
