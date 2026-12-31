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

import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  changeProcessorType,
  decoderFormats,
  type DecoderFormat,
  type FieldRemapper,
  idFieldTypes,
  isCalculatedProcessor,
  isFieldRemapper,
  logFieldTypes,
  pipelineFormats,
  type Processor,
  type PipelineFormat,
  type OrderAction
} from '../model/log-pipeline';
import { GrokFields } from './grok-fields';
import { CalculationFields } from './calculation-fields';
import { LookupFields } from './lookup-fields';
import { CategoryFields } from './category-fields';
import { ArrayFields } from './array-fields';
import { ArrayMapFields } from './array-map-fields';
import { FieldRemapperFields } from './field-remapper-fields';
import { OrderActions } from './order-actions';
import styles from './log-pipelines.module.css';

type Remapper = Extract<Processor, { type: 'remapper' }>;
function RemapFields({ value, change }: { value: Remapper; change: (next: Remapper) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <label>
        {t('logPipelines.format')}
        <select
          data-testid="processor-format"
          value={value.format ?? 'auto'}
          onChange={e => change({ ...value, format: e.target.value as PipelineFormat })}
        >
          {pipelineFormats.map(format => (
            <option key={format} value={format}>
              {t('logPipelines.formats.' + format)}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.flags}>
        <label>
          <input
            type="checkbox"
            data-testid="processor-preserve"
            checked={value.preserveSource ?? false}
            onChange={e => change({ ...value, preserveSource: e.target.checked })}
          />
          {t('logPipelines.preserve')}
        </label>
        <label>
          <input
            type="checkbox"
            data-testid="processor-override"
            checked={value.overrideTarget ?? false}
            onChange={e => change({ ...value, overrideTarget: e.target.checked })}
          />
          {t('logPipelines.override')}
        </label>
      </div>
    </>
  );
}

type TargetProcessor = Exclude<
  Processor,
  { type: 'exclude_attribute' | 'array' | 'array_map' | 'grok' } | FieldRemapper
>;

function TargetFields({ value, change }: { value: TargetProcessor; change: (next: Processor) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <label>
        {t('logPipelines.target')}
        <Input
          required
          data-testid="processor-target"
          maxLength={200}
          value={value.target ?? ''}
          onChange={event => change({ ...value, target: event.target.value })}
        />
      </label>
      {value.type === 'remapper' && <RemapFields value={value} change={change} />}
      {value.type === 'decoder' && (
        <label>
          {t('logPipelines.decoderFormat')}
          <select
            data-testid="processor-format"
            value={value.format}
            onChange={event => change({ ...value, format: event.target.value as DecoderFormat })}
          >
            {decoderFormats.map(format => (
              <option key={format} value={format}>
                {t('logPipelines.decoderFormats.' + format)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

type ProcessorFieldsProps = {
  value: Processor;
  index: number;
  count: number;
  change: (value: Processor) => void;
  order: (action: OrderAction) => void;
};

function OperationFields({ value, change }: Pick<ProcessorFieldsProps, 'value' | 'change'>) {
  if (value.type === 'grok') return <GrokFields value={value} change={change} />;
  if (value.type === 'array') return <ArrayFields value={value} change={change} />;
  if (value.type === 'array_map') return <ArrayMapFields value={value} change={change} />;
  if (isFieldRemapper(value)) return <FieldRemapperFields value={value} change={change} />;
  if (value.type === 'exclude_attribute') return null;
  return (
    <>
      <TargetFields value={value} change={change} />
      {value.type === 'lookup' && <LookupFields value={value} change={change} />}
      {value.type === 'url' && <FieldRemapperFields value={value} change={change} />}
    </>
  );
}

export function ProcessorFields({ value, index, count, change, order }: ProcessorFieldsProps) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      data-testid="processor-row"
      aria-label={t('logPipelines.processorN', { n: index + 1 })}
      className={styles.processor}
    >
      <label>
        {t('logPipelines.processor')}
        <select
          data-testid="processor-type"
          value={value.type}
          onChange={e => change(changeProcessorType(value, e.target.value as Processor['type']))}
        >
          <option value="remapper">{t('logPipelines.remap')}</option>
          <option value="exclude_attribute">{t('logPipelines.exclude')}</option>
          {[...logFieldTypes, ...idFieldTypes].map(type => (
            <option key={type} value={type}>
              {t('logPipelines.fieldRemappers.' + type)}
            </option>
          ))}
          <option value="decoder">{t('logPipelines.decoder')}</option>
          <option value="url">{t('logPipelines.url')}</option>
          <option value="arithmetic">{t('logPipelines.arithmetic')}</option>
          <option value="string_builder">{t('logPipelines.stringBuilder')}</option>
          <option value="category">{t('logPipelines.category')}</option>
          <option value="grok">{t('logPipelines.grok.name')}</option>
          <option value="lookup">{t('logPipelines.lookupFields.name')}</option>
          <option value="array">{t('logPipelines.arrayFields.array')}</option>
          <option value="array_map">{t('logPipelines.arrayFields.array_map')}</option>
        </select>
      </label>
      {isCalculatedProcessor(value) ? (
        <CalculationFields value={value} change={change} />
      ) : 'source' in value ? (
        <label>
          {t(isFieldRemapper(value) || value.type === 'url' ? 'logPipelines.primarySource' : 'logPipelines.source')}
          <Input
            required
            data-testid="processor-source"
            value={value.source}
            maxLength={200}
            onChange={e => change({ ...value, source: e.target.value })}
          />
        </label>
      ) : null}
      <OperationFields value={value} change={change} />
      <OrderActions kind="processor" index={index} count={count} change={order} />
      {value.type === 'category' && <CategoryFields value={value} change={change} />}
    </div>
  );
}
