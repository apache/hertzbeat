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

import { randomUUID } from 'node:crypto';
import { defineConfig } from '@playwright/test';
import { localPort } from './tests/browser/release/sandbox';

process.env.HB_RELEASE_RUN ??= randomUUID();
if (!/^[a-z0-9-]{1,80}$/.test(process.env.HB_RELEASE_RUN)) throw new Error('Invalid release run name');

export default defineConfig({
  testDir: './tests/browser/release',
  testMatch: '**/*.live.ts',
  fullyParallel: false,
  forbidOnly: true,
  failOnFlakyTests: true,
  workers: 1,
  retries: 0,
  repeatEach: 2,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  reporter: [['./tests/browser/release/evidence.ts']],
  outputDir: '.tmp/release/' + process.env.HB_RELEASE_RUN + '/playwright',
  use: {
    baseURL: process.env.HB_RELEASE_HTTP_PORT ? 'http://127.0.0.1:' + localPort('HTTP') : undefined,
    locale: 'en-US',
    timezoneId: 'UTC',
    viewport: { width: 1440, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
    serviceWorkers: 'block',
    actionTimeout: 12_000,
    navigationTimeout: 24_000,
    trace: 'off',
    video: 'off',
    screenshot: 'off'
  }
});
