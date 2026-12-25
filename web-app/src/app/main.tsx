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

import 'antd/dist/reset.css';
import 'react-grid-layout/css/styles.css';
import './styles.css';

import { Button, ConfigProvider } from 'antd';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { installBrowserRandomUuid } from '@/core/browser-random-uuid';
import { initialLocale, initializeI18n, type SupportedLocale } from '@/core/i18n/i18n';
import { readRuntimeTheme } from '@/core/runtime-preferences';
import { RouteStateFrame } from '@/shared/route-state/route-state';
import { createHertzBeatTheme } from '@/shared/theme/hertzbeat-theme';

import { AppProviders } from './providers';
import { AppRouter } from './router';

declare const __HB_STARTUP_MESSAGES__: Record<SupportedLocale, { title: string; retry: string; loading: string }>;

const container = document.getElementById('root');
if (!container) throw new Error('The HertzBeat application root was not found.');
const root = createRoot(container);

async function bootstrap() {
  installBrowserRandomUuid();
  const theme = readRuntimeTheme();
  document.documentElement.dataset.theme = theme;
  const messages = __HB_STARTUP_MESSAGES__[initialLocale()];
  function renderState(kind: 'loading' | 'error') {
    root.render(
      <ConfigProvider theme={createHertzBeatTheme(theme)}>
        <RouteStateFrame
          placement="viewport"
          kind={kind}
          headingLevel={1}
          title={kind === 'loading' ? messages.loading : messages.title}
          action={kind === 'error' ? <Button onClick={() => window.location.reload()}>{messages.retry}</Button> : null}
        />
      </ConfigProvider>
    );
  }
  const loading = window.setTimeout(() => renderState('loading'), 300);
  try {
    await initializeI18n().catch(() => initializeI18n());
  } catch {
    renderState('error');
    return;
  } finally {
    window.clearTimeout(loading);
  }

  root.render(
    <StrictMode>
      <AppProviders>
        <AppRouter />
      </AppProviders>
    </StrictMode>
  );
}

void bootstrap();
