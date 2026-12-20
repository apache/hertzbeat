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

import { useTranslation } from 'react-i18next';
import type { ArrayProcessor, ArrayMap, ArrayMapStep } from '../model/array-processor';
import { elementLabels } from '../model/array-processor';
function StepSummary({ step }: { step: ArrayMapStep }) {
  const { t } = useTranslation();
  let text: string;
  switch (step.type) {
    case 'remapper':
      text = [
        [step.source, ...(step.fallbackSources ?? [])].join(', '),
        t('logPipelines.formats.' + (step.format ?? 'auto')),
        step.preserveSource && t('logPipelines.preserve'),
        step.overrideTarget && t('logPipelines.override')
      ]
        .filter(Boolean)
        .join(' · ');
      break;
    case 'arithmetic':
      text = step.expression + (step.replaceMissing ? ' · ' + t('logPipelines.missingZero') : '');
      break;
    case 'string_builder':
      text = step.template + (step.replaceMissing ? ' · ' + t('logPipelines.missingEmpty') : '');
      break;
    case 'category':
      text = step.categories.map(c => c.query + ' → ' + c.name).join(', ');
      break;
  }
  return (
    <>
      {t(elementLabels[step.type])} · <code style={{ whiteSpace: 'pre-wrap' }}>{text}</code> →{' '}
      <code>{step.target}</code>
    </>
  );
}
export function ArraySummary({ value }: { value: ArrayProcessor | ArrayMap }) {
  const { t } = useTranslation();
  if (value.type === 'array_map')
    return (
      <>
        {t('logPipelines.arrayFields.array_map')} ·{' '}
        <code>
          {value.source} → {value.target}
        </code>
        {value.preserveSource && ' · ' + t('logPipelines.preserve')}
        <ol>
          {value.processors.map((step, i) => (
            <li key={i}>
              <StepSummary step={step} />
            </li>
          ))}
        </ol>
      </>
    );
  return (
    <>
      {t('logPipelines.arrayFields.' + value.operation)} · <code>{value.source}</code>
      {value.operation === 'select' && (
        <>
          {' '}
          · <code>{value.filter}</code> · <code>{value.valueToExtract}</code>
        </>
      )}
      {value.operation === 'key-value' && (
        <>
          {' '}
          · <code>{value.keyToExtract}</code> / <code>{value.valueToExtract}</code>
        </>
      )}
      {' → '}
      <code>{value.target ?? t('logPipelines.arrayFields.root')}</code>
      {value.operation === 'append' && value.preserveSource && ' · ' + t('logPipelines.preserve')}
      {value.operation === 'key-value' && value.overrideTarget && ' · ' + t('logPipelines.override')}
    </>
  );
}
