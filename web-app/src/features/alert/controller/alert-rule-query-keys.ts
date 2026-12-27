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

import type { AlertRuleQuery } from '../model/alert-rule-model';
import type { SupportedLocale } from '@/core/i18n/i18n';

const rootKey = ['alert-rules'] as const;

export const alertRuleQueryKeys = {
  // TanStack partially matches the options object across all searches and pages.
  lists: () => [...rootKey, {}] as const,
  list: (query: AlertRuleQuery) => [...rootKey, query] as const,
  // Null identifies a disabled detail read; every backend request uses a positive id.
  detail: (id: number | null) => [...rootKey, 'detail', id] as const,
  datasourceStatus: () => [...rootKey, 'datasource-status'] as const,
  targetApps: (locale: SupportedLocale) => [...rootKey, 'target-apps', locale] as const,
  targetCatalog: (locale: SupportedLocale) => [...rootKey, 'target-catalog', locale] as const,
  targetHierarchy: (app: string, locale: SupportedLocale) => [...rootKey, 'target-hierarchy', app, locale] as const,
  targetBindings: (app: string) => [...rootKey, 'target-bindings', app] as const
};
