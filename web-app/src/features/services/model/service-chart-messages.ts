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

import type { TFunction } from 'i18next';
import type { HertzBeatPersesPrimitiveMessages } from '@/platform/perses';

export function serviceChartMessages(t: TFunction): HertzBeatPersesPrimitiveMessages {
  return {
    loading: t('entity.signals.query.loading'),
    empty: t('entity.signals.query.empty'),
    truncated: t('entity.signals.query.truncated'),
    truncationUnknown: t('entity.signals.query.truncationUnknown'),
    runtimeError: t('entity.signals.query.runtimeError'),
    failures: {
      'perses.query.invalid': t('entity.signals.query.invalid'),
      'perses.query.permission': t('entity.signals.query.permission'),
      'perses.query.overloaded': t('entity.signals.query.overloaded'),
      'perses.query.unavailable': t('entity.signals.query.unavailable'),
      'perses.query.contract': t('entity.signals.query.contract')
    }
  };
}
