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

import { forwardingCollector } from '../model/instrumentation-setup';

export function translateBackend(t: TFunction, key: string) {
  return t(key, { defaultValue: t('instrumentation.v2.unknownGuidance') });
}

export function sourceRoute(t: TFunction, id: string) {
  const collector = forwardingCollector(id);
  const source = t(
    `instrumentation.v2.directory.${collector === 'hertzbeat_hybrid_collector' ? 'task' : 'source'}.${id}`
  );
  const via =
    collector === 'hertzbeat_hybrid_collector'
      ? 'HertzBeat Hybrid Collector'
      : collector === 'opentelemetry_collector'
        ? 'OpenTelemetry Collector Contrib'
        : undefined;
  const start = id === 'opentelemetry_collector' ? 'OTLP' : id === 'quick_start' ? 'telemetrygen' : source;
  return [start, via, t('instrumentation.v2.directory.destination')].filter(Boolean).join(' → ');
}

export function intakeSender(t: TFunction, sourceId?: string, recipeId?: string) {
  const name = (id: string) => t(`instrumentation.v2.directory.source.${id}`);
  const collector = forwardingCollector(recipeId);
  if (collector) {
    if (sourceId && sourceId !== collector && (sourceId === 'nginx' || collector === 'opentelemetry_collector'))
      return t('instrumentation.v2.guided.throughCollector', { source: name(sourceId), collector: name(collector) });
    return name(collector);
  }
  if (sourceId === 'quick_start') return 'telemetrygen';
  return sourceId && sourceId !== 'other_languages' ? name(sourceId) : t('instrumentation.v2.guided.application');
}
