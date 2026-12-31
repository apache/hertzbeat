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

import { MinusCircleOutlined } from '@ant-design/icons';
import { useRef } from 'react';
import styles from './explore-log-analysis.module.css';
import { Button } from 'antd';
import type { TFunction } from 'i18next';
import { LOG_MEASURE_FUNCTIONS, sameLogMeasure, type LogAnalysisState, type LogMeasure } from '@/platform/perses';
import type { LogFacetField } from '../model/explore-log-facets';
import { LogMeasureSelector } from './explore-log-measure-selector';

type Props = {
  value: LogAnalysisState;
  fields: LogFacetField[];
  extraFields?: string[] | undefined;
  onChange: (value: LogAnalysisState) => void;
  t: TFunction;
};
export function ExploreAdditionalMeasures({ value, fields, extraFields = [], onChange, t }: Props) {
  const measures = value.additionalMeasures ?? [];
  const addButton = useRef<HTMLButtonElement>(null);
  const excluded = value.measure ? [value.measure, ...measures] : measures;
  const options = [...fields.map(field => field.id), ...extraFields];
  const next = nextMeasure(options, excluded);
  const apply = (list: LogMeasure[]) => onChange({ ...value, additionalMeasures: list.length ? list : undefined });
  return (
    <fieldset className={styles.additional}>
      <legend>{t('explore.logAnalysis.additionalMeasures')}</legend>
      {measures.map((measure, index) => (
        <div className={styles.measureRow} key={JSON.stringify(measure)}>
          <LogMeasureSelector
            {...{ measure, fields, extraFields, t }}
            excludedMeasures={excluded}
            onChange={changed => {
              if (changed) apply(measures.map((old, i) => (i === index ? changed : old)));
            }}
          />
          <Button
            danger
            type="text"
            title={t('explore.logAnalysis.removeMeasure', { index: index + 1 })}
            aria-label={t('explore.logAnalysis.removeMeasure', { index: index + 1 })}
            icon={<MinusCircleOutlined aria-hidden />}
            onClick={() => {
              apply(measures.filter((_, i) => i !== index));
              requestAnimationFrame(() => addButton.current?.focus());
            }}
          />
        </div>
      ))}
      <Button
        ref={addButton}
        disabled={!next || measures.length >= 3}
        onClick={() => {
          if (next) apply([...measures, next]);
        }}
      >
        {t('explore.logAnalysis.addMeasure')}
      </Button>
    </fieldset>
  );
}

function nextMeasure(fields: string[], excluded: LogMeasure[]) {
  for (const fn of LOG_MEASURE_FUNCTIONS) {
    for (const field of fields) {
      if (fn !== 'unique' && field.startsWith('builtin:')) continue;
      const candidate = { function: fn, field };
      if (!excluded.some(measure => sameLogMeasure(candidate, measure))) return candidate;
    }
  }
}
