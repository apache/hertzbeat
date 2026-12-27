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

import { Button } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { elementStep, elementTypes, elementLabels, type ArrayMap, type ArrayMapStep } from '../model/array-processor';
import { pipelineFormats, reorder, type PipelineFormat, type OrderAction } from '../model/log-pipeline';
import { ArrayText, ArrayFlag } from './array-fields';
import { CategoryFields } from './category-fields';
import { CalculationFields } from './calculation-fields';
import { OrderActions } from './order-actions';
import styles from './log-pipelines.module.css';

function ElementFallbacks({ sources, change }: { sources: string[]; change: (next: string[]) => void }) {
  const { t } = useTranslation();
  return (
    <div>
      {sources.map((source, index) => (
        <div key={index} className={styles.fields}>
          <ArrayText
            id="array-step-fallback"
            label={t('logPipelines.fallbackSources')}
            value={source}
            change={input => change(sources.map((v, i) => (i === index ? input : v)))}
          />
          <OrderActions
            kind="processor"
            index={index}
            count={sources.length}
            change={action => change(reorder(sources, index, action))}
          />
        </div>
      ))}
      <Button
        size="small"
        data-testid="array-fallback-add"
        disabled={sources.length >= 15}
        onClick={() => change([...sources, ''])}
      >
        {t('logPipelines.arrayFields.addFallback')}
      </Button>
    </div>
  );
}

function StepFields({ value, change }: { value: ArrayMapStep; change: (v: ArrayMapStep) => void }) {
  const { t } = useTranslation();
  if (value.type === 'arithmetic' || value.type === 'string_builder')
    return <CalculationFields value={value} change={change} />;
  if (value.type === 'category') return <CategoryFields value={value} change={change} />;
  return (
    <>
      <ArrayText
        label={t('logPipelines.source')}
        id="array-step-source"
        value={value.source}
        change={source => change({ ...value, source })}
      />
      <ElementFallbacks
        sources={value.fallbackSources ?? []}
        change={sources => change({ ...value, fallbackSources: sources.length ? sources : undefined })}
      />
      <label>
        {t('logPipelines.format')}
        <select
          data-testid="array-step-format"
          value={value.format ?? 'auto'}
          onChange={e => change({ ...value, format: e.target.value as PipelineFormat })}
        >
          {pipelineFormats.map(f => (
            <option key={f} value={f}>
              {t('logPipelines.formats.' + f)}
            </option>
          ))}
        </select>
      </label>
      <ArrayFlag
        label={t('logPipelines.preserve')}
        id="array-step-preserve"
        value={value.preserveSource ?? false}
        change={preserveSource => change({ ...value, preserveSource })}
      />
      <ArrayFlag
        label={t('logPipelines.override')}
        id="array-step-override"
        value={value.overrideTarget ?? false}
        change={overrideTarget => change({ ...value, overrideTarget })}
      />
    </>
  );
}
function MapStepRow({
  step,
  index,
  count,
  change,
  order
}: {
  step: ArrayMapStep;
  index: number;
  count: number;
  change: (next: ArrayMapStep) => void;
  order: (action: OrderAction) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={styles.processor}
      role="group"
      aria-label={t('logPipelines.processorN', { n: index + 1 })}
      data-testid="array-map-step"
    >
      <label>
        {t('logPipelines.processor')}
        <select
          data-testid="array-step-type"
          value={step.type}
          onChange={e => change(elementStep(e.target.value as ArrayMapStep['type']))}
        >
          {elementTypes.map(type => (
            <option key={type} value={type}>
              {t(elementLabels[type])}
            </option>
          ))}
        </select>
      </label>
      <StepFields value={step} change={change} />
      <ArrayText
        label={t('logPipelines.target')}
        id="array-step-target"
        value={step.target}
        change={target => change({ ...step, target })}
      />
      <OrderActions kind="processor" index={index} count={count} disableRemove={count === 1} change={order} />
    </div>
  );
}

export function ArrayMapFields({ value, change }: { value: ArrayMap; change: (v: ArrayMap) => void }) {
  const { t } = useTranslation();
  const [keys, setKeys] = useState(() => value.processors.map(() => crypto.randomUUID()));
  const order = (index: number, action: OrderAction) => {
    setKeys(reorder(keys, index, action));
    change({ ...value, processors: reorder(value.processors, index, action) });
  };
  const update = (index: number, next: ArrayMapStep) =>
    change({ ...value, processors: value.processors.map((p, i) => (i === index ? next : p)) });
  return (
    <>
      <ArrayText
        label={t('logPipelines.target')}
        id="processor-target"
        value={value.target}
        change={target => change({ ...value, target })}
      />
      <ArrayFlag
        label={t('logPipelines.preserve')}
        id="processor-preserve"
        value={value.preserveSource}
        change={preserveSource => change({ ...value, preserveSource })}
      />
      <fieldset className={styles.pipeline}>
        <legend>{t('logPipelines.arrayFields.steps')}</legend>
        {value.processors.map((step, i) => (
          <MapStepRow
            key={keys[i]}
            step={step}
            index={i}
            count={value.processors.length}
            change={next => update(i, next)}
            order={action => order(i, action)}
          />
        ))}
        <Button
          data-testid="array-step-add"
          size="small"
          disabled={value.processors.length >= 20}
          onClick={() => {
            setKeys([...keys, crypto.randomUUID()]);
            change({ ...value, processors: [...value.processors, elementStep('remapper')] });
          }}
        >
          {t('logPipelines.addProcessor')}
        </Button>
      </fieldset>
    </>
  );
}
