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

import type { theme } from 'antd';

import { isRuntimeHealth, runtimeHealthLabel, runtimeHealthToken } from '@/shared/service-catalog/runtime-health';

type Token = ReturnType<typeof theme.useToken>['token'];
type Translate = (key: string) => string;

function mapHealthState(value?: string | null) {
  const normalized = value?.trim().toLowerCase();
  // Legacy monitor topology nodes publish "warning". It is distinct from entity "degraded".
  if (normalized === 'warning') return normalized;
  return normalized && isRuntimeHealth(normalized) ? normalized : 'unknown';
}

export function mapHealthDescription(t: Translate, value?: string | null) {
  const state = mapHealthState(value);
  return state === 'warning' ? t('topology.legend.warning') : runtimeHealthLabel(t, state);
}

export function mapHealthColor(token: Token, value?: string | null) {
  const state = mapHealthState(value);
  return state === 'warning' ? token.colorWarning : token[runtimeHealthToken(state)];
}
