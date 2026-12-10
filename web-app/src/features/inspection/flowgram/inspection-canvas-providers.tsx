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
import { ConfigProvider } from 'antd';
import type { ComponentProps, ReactNode } from 'react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '@/core/i18n/i18n';
type Props = {
  config: Pick<ComponentProps<typeof ConfigProvider>, 'theme' | 'locale' | 'direction'>;
  client: QueryClient;
  children: ReactNode;
};
export function InspectionCanvasProviders({ config, client, children }: Props) {
  return (
    <ConfigProvider
      {...(config.theme ? { theme: config.theme } : {})}
      {...(config.locale ? { locale: config.locale } : {})}
      {...(config.direction ? { direction: config.direction } : {})}
    >
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
      </QueryClientProvider>
    </ConfigProvider>
  );
}
