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

import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { PersesServiceMap } from './perses-service-map';

describe('Perses service map health accessibility', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('keeps the node name as its label and exposes health as its description', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <PersesServiceMap
          label="Service map"
          nodes={[
            {
              id: 'service:checkout',
              name: 'checkout-api',
              icon: '',
              status: 'degraded',
              health: 'degraded'
            }
          ]}
          edges={[]}
          structure="single-node"
          onSelect={() => undefined}
          onHover={() => undefined}
          onReady={() => undefined}
          onScale={() => undefined}
        />
      </I18nextProvider>
    );

    const node = screen.getByRole('button', { name: 'checkout-api' });
    expect(node).toHaveAttribute('aria-label', 'checkout-api');
    expect(node).toHaveAttribute('aria-description', i18n.t('serviceMap.healthValues.degraded'));
  });
});
