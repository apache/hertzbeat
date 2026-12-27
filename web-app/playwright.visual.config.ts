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
import base, { liveSseFixture } from './playwright.config';

export default defineConfig({
  ...base,
  webServer: [
    liveSseFixture,
    {
      command: 'node scripts/browser/serve-ui-build.mjs',
      url: base.use?.baseURL,
      reuseExistingServer: false,
      timeout: 30_000
    }
  ],
  testMatch: '**/global-visual.ts',
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } }
  ],
  workers: 2,
  retries: 0,
  timeout: 480000,
  use: {
    ...base.use,
    serviceWorkers: 'block',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    deviceScaleFactor: 1,
    timezoneId: 'UTC',
    actionTimeout: 8000,
    navigationTimeout: 20000
  },
  outputDir: '.tmp/visual-results',
  reporter: [['line'], ['html', { open: 'never', outputFolder: '.tmp/visual-report' }]]
});
