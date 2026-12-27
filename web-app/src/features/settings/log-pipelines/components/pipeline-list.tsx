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
import {
  isCalculatedProcessor,
  isFieldRemapper,
  isIdRemapper,
  type CalculatedProcessor,
  type FieldRemapper,
  type Pipeline,
  type Processor
} from '../model/log-pipeline';
import styles from './log-pipelines.module.css';
import { ArraySummary } from './array-summary';

function FallbackSummary({ sources }: { sources?: string[] | undefined }) {
  const { t } = useTranslation();
  return sources?.length ? (
    <>
      {' '}
      · {t('logPipelines.fallbackSources')} <code>{sources.join(', ')}</code>
    </>
  ) : null;
}

function CalculationSummary({ value }: { value: CalculatedProcessor }) {
  const { t } = useTranslation();
  const numeric = value.type === 'arithmetic';
  return (
    <>
      {t(numeric ? 'logPipelines.arithmetic' : 'logPipelines.stringBuilder')} ·{' '}
      <code style={{ whiteSpace: 'pre-wrap' }}>{numeric ? value.expression : value.template}</code> →{' '}
      <code>{value.target}</code>
      {value.replaceMissing && ' · ' + t(numeric ? 'logPipelines.missingZero' : 'logPipelines.missingEmpty')}
    </>
  );
}

function FieldSummary({ value }: { value: FieldRemapper }) {
  const { t } = useTranslation();
  return (
    <>
      {t('logPipelines.fieldRemappers.' + value.type)} · {t('logPipelines.primarySource')} <code>{value.source}</code>
      <FallbackSummary sources={value.fallbackSources} />
      {isIdRemapper(value) && (
        <>
          {' '}
          · {t('logPipelines.idFormat')} {t('logPipelines.idFormats.' + (value.format ?? 'auto'))}
        </>
      )}
    </>
  );
}

function LookupSummary({ value }: { value: Extract<Processor, { type: 'lookup' }> }) {
  const { t } = useTranslation();
  return (
    <>
      {t('logPipelines.lookupFields.name')} ·{' '}
      <code>
        {value.source} → {value.target}
      </code>{' '}
      ·{' '}
      {'reference' in value.lookup ? (
        <code>
          {value.lookup.reference.table}.{value.lookup.reference.column}
        </code>
      ) : (
        t('logPipelines.lookupFields.inline')
      )}
    </>
  );
}

function ProcessorSummary({ value }: { value: Processor }) {
  const { t } = useTranslation();
  if (value.type === 'array' || value.type === 'array_map') return <ArraySummary value={value} />;
  if (value.type === 'grok')
    return (
      <>
        {t('logPipelines.grok.name')} · <code>{value.source}</code>
        <pre className={styles.ruleSummary}>{value.grok.matchRules}</pre>
      </>
    );
  if (value.type === 'lookup') return <LookupSummary value={value} />;
  if (value.type === 'category')
    return (
      <>
        {t('logPipelines.category')} → <code>{value.target}</code>
        <ol>
          {value.categories.map(category => (
            <li key={category.name}>
              {category.name} · <code>{category.query}</code>
            </li>
          ))}
        </ol>
      </>
    );
  if (isCalculatedProcessor(value)) return <CalculationSummary value={value} />;
  if (isFieldRemapper(value)) return <FieldSummary value={value} />;
  if (value.type === 'exclude_attribute')
    return (
      <>
        {t('logPipelines.exclude')} · <code>{value.source}</code>
      </>
    );
  if (value.type === 'url' || value.type === 'decoder')
    return (
      <>
        {t('logPipelines.' + value.type)} ·{' '}
        <code>
          {value.source} → {value.target}
        </code>
        {value.type === 'decoder' ? (
          ' · ' + t('logPipelines.decoderFormats.' + value.format)
        ) : (
          <FallbackSummary sources={value.fallbackSources} />
        )}
      </>
    );
  return <RemapSummary value={value} />;
}

function RemapSummary({ value }: { value: Extract<Processor, { type: 'remapper' }> }) {
  const { t } = useTranslation();
  return (
    <>
      {t('logPipelines.remap')} ·{' '}
      <code>
        {value.source} → {value.target}
      </code>
      {' · '}
      {t('logPipelines.formats.' + (value.format ?? 'auto'))}
      {value.preserveSource && ' · ' + t('logPipelines.preserve')}
      {value.overrideTarget && ' · ' + t('logPipelines.override')}
    </>
  );
}

export function PipelineList({ pipelines }: { pipelines: Pipeline[] }) {
  const { t } = useTranslation();
  if (pipelines.length === 0) return <p>{t('logPipelines.empty')}</p>;
  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{t('logPipelines.name')}</th>
            <th>{t('logPipelines.query')}</th>
            <th>{t('logPipelines.state')}</th>
            <th>{t('logPipelines.processors')}</th>
          </tr>
        </thead>
        <tbody>
          {pipelines.map(p => (
            <tr key={p.name} data-testid="pipeline-row">
              <th scope="row">{p.name}</th>
              <td>
                <code>{p.query}</code>
              </td>
              <td>{t(p.enabled ? 'logPipelines.enabled' : 'logPipelines.disabled')}</td>
              <td>
                <ol>
                  {p.processors.map((processor, i) => (
                    <li key={i} data-testid="processor-row">
                      <ProcessorSummary value={processor} />
                    </li>
                  ))}
                </ol>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
