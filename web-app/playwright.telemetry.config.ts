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
import { defineConfig } from '@playwright/test';

// This opt-in suite publishes an endpoint and sends data to a disposable, same-origin server.
const port = process.env.HB_TELEMETRY_TEST_PORT;
const enabled =
  process.env.HB_TELEMETRY_DISPOSABLE === '1' && port && /^[1-9][0-9]{3,4}$/.test(port) && Number(port) <= 65535;
export default defineConfig({
  testDir: './tests/browser',
  testMatch: 'telemetry-onboarding.live.ts',
  workers: 1,
  retries: 0,
  timeout: 100_000,
  expect: { timeout: 12_000 },
  preserveOutput: 'never',
  reporter: 'line',
  outputDir: '.tmp/playwright-telemetry',
  use: {
    baseURL: enabled ? `http://127.0.0.1:${port}` : undefined,
    locale: 'en-US',
    actionTimeout: 9_000,
    navigationTimeout: 22_000,
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    serviceWorkers: 'block'
  }
});
