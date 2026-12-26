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

import { Button, Form, InputNumber, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { objectiveWindows } from '../model/service-context';
import type { ObjectiveDraft, ObjectiveTargetDraft } from '../model/service-objective-draft';
import styles from './service-context.module.css';

const targetLabels = {
  REQUESTS: 'target',
  METRIC: 'metricTarget',
  MONITOR: 'uptimeTarget',
  TIME_SLICE: 'uptimeTarget'
};

export function ObjectiveTargets({
  draft,
  change
}: {
  draft: ObjectiveDraft;
  change: (value: ObjectiveDraft) => void;
}) {
  const { t } = useTranslation();
  const { days, target, additional } = draft;
  const taken = additional.map(item => item.windowDays);
  const free = objectiveWindows.find(window => window !== days && !taken.includes(window));
  return (
    <>
      <div className={styles.metricCounters}>
        <TargetPercentage
          id="service-slo-target"
          label={t('serviceMap.context.' + targetLabels[draft.mode])}
          value={target}
          change={next => change({ ...draft, target: next })}
        />
        <TargetWindow
          id="service-slo-window"
          value={days}
          excluded={taken}
          disabled={target === null}
          change={next => change({ ...draft, days: next })}
        />
      </div>
      {target !== null && (
        <div>
          {additional.map((item, index) => (
            <AdditionalTargetFields
              key={index}
              index={index}
              item={item}
              excluded={[days, ...taken.filter(window => window !== item.windowDays)]}
              change={next =>
                change({ ...draft, additional: additional.map((row, at) => (at === index ? next : row)) })
              }
              remove={() => change({ ...draft, additional: additional.filter((_, at) => at !== index) })}
            />
          ))}
          {free !== undefined && (
            <Button
              type="link"
              size="small"
              onClick={() => change({ ...draft, additional: [...additional, { windowDays: free, target }] })}
            >
              {t('serviceMap.context.addTarget')}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function AdditionalTargetFields({
  index,
  item,
  excluded,
  change,
  remove
}: {
  index: number;
  item: ObjectiveTargetDraft;
  excluded: number[];
  change: (value: ObjectiveTargetDraft) => void;
  remove: () => void;
}) {
  const { t } = useTranslation();
  const id = 'service-slo-target-' + index;
  return (
    <div className={styles.additionalTarget}>
      <TargetPercentage
        id={id}
        label={t('serviceMap.context.additionalTarget')}
        value={item.target}
        change={target => change({ ...item, target })}
      />
      <TargetWindow
        id={id + '-window'}
        value={item.windowDays}
        excluded={excluded}
        disabled={false}
        change={windowDays => change({ ...item, windowDays })}
      />
      <Button
        type="text"
        className={styles.removeTarget ?? ''}
        aria-label={t('serviceMap.context.removeTarget', { count: item.windowDays })}
        onClick={remove}
      >
        {t('serviceMap.context.removeAdditionalTarget')}
      </Button>
    </div>
  );
}

function TargetPercentage({
  id,
  label,
  value,
  change
}: {
  id: string;
  label: string;
  value: number | null;
  change: (value: number | null) => void;
}) {
  return (
    <Form.Item label={label} htmlFor={id}>
      <InputNumber id={id} value={value} min={0.01} max={100} precision={2} suffix="%" onChange={change} />
    </Form.Item>
  );
}

function TargetWindow({
  id,
  value,
  excluded,
  disabled,
  change
}: {
  id: string;
  value: number;
  excluded: number[];
  disabled: boolean;
  change: (value: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <Form.Item label={t('serviceMap.context.window')} htmlFor={id}>
      <Select
        id={id}
        disabled={disabled}
        value={value}
        onChange={change}
        popupMatchSelectWidth={false}
        classNames={{ popup: { root: styles.componentMenu ?? '' } }}
        options={objectiveWindows
          .filter(window => !excluded.includes(window))
          .map(window => ({ value: window, label: t('serviceMap.context.days', { count: window }) }))}
      />
    </Form.Item>
  );
}
