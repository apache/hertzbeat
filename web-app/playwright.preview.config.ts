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
import visual from './playwright.visual.config';

const pixels = { threshold: 0.15, maxDiffPixels: 80 };
const baselineRoot = process.env.HERTZBEAT_VISUAL_BASELINES || '.tmp/visual-baselines';

export default defineConfig({
  ...visual,
  testMatch: '**/visual-preview.ts',
  timeout: 45_000,
  use: {
    ...visual.use,
    video: 'on',
    screenshot: 'on'
  },
  expect: {
    ...visual.expect,
    toMatchSnapshot: pixels,
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      ...pixels
    }
  },
  snapshotPathTemplate: baselineRoot + '/{platform}/{projectName}/{arg}{ext}',
  updateSnapshots: 'none',
  outputDir: '.tmp/preview-results',
  reporter: [['line'], ['html', { open: 'never', outputFolder: '.tmp/preview-report' }]]
});
