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

import { Form, InputNumber, Select, Switch } from 'antd';
import { useTranslation } from 'react-i18next';
import type { BurnRateDraft, BurnRateTarget } from '../model/service-burn-rate';
import type { BurnRateConfiguration } from '../model/service-context';
import styles from './service-context.module.css';

type Props = {
  targets: BurnRateTarget[];
  draft: BurnRateDraft | undefined;
  initial: BurnRateConfiguration | null | undefined;
  invalid: boolean;
  change: (next: BurnRateDraft | undefined) => void;
};

export function ServiceBurnRateFields({ targets, draft, initial, invalid, change }: Props) {
  const { t } = useTranslation();
  if (!draft && targets.length === 0) return null;
  return (
    <>
      <Form.Item label={t('serviceMap.context.burn.title')} htmlFor="service-burn-rate-enabled">
        <Switch
          id="service-burn-rate-enabled"
          size="small"
          checked={draft?.enabled ?? false}
          disabled={targets.length === 0 && !draft?.enabled}
          onChange={enabled => {
            if (!enabled) {
              change(initial ? { ...initial, enabled: false } : undefined);
              return;
            }
            const target =
              targets.find(window => window.windowDays === draft?.targetDays) ??
              targets.find(window => window.windowDays === 30) ??
              targets[0];
            if (target) {
              change({
                enabled: true,
                targetDays: target.windowDays,
                longMinutes: draft?.longMinutes ?? 60,
                shortMinutes: draft?.shortMinutes ?? 5,
                threshold: draft?.threshold ?? Math.min(6, Math.floor(target.maxMultiplier * 100) / 100)
              });
            }
          }}
        />
      </Form.Item>
      {draft?.enabled && <BurnRateConditions draft={draft} targets={targets} change={change} />}
      {invalid && <p role="alert">{t('serviceMap.context.burn.invalid')}</p>}
    </>
  );
}

function BurnRateConditions({
  draft,
  targets,
  change
}: {
  draft: BurnRateDraft;
  targets: BurnRateTarget[];
  change: (next: BurnRateDraft) => void;
}) {
  const { t } = useTranslation();
  const hasTarget = targets.some(target => target.windowDays === draft.targetDays);
  return (
    <>
      <div className={styles.metricCounters}>
        <Form.Item label={t('serviceMap.context.burn.target')} htmlFor="service-burn-rate-target">
          <Select<number>
            id="service-burn-rate-target"
            value={hasTarget ? draft.targetDays : null}
            popupMatchSelectWidth={false}
            classNames={{ popup: { root: styles.componentMenu ?? '' } }}
            options={targets.map(({ windowDays }) => ({
              value: windowDays,
              label: t('serviceMap.context.days', { count: windowDays })
            }))}
            onChange={targetDays => change({ ...draft, targetDays })}
          />
        </Form.Item>
        <Form.Item label={t('serviceMap.context.burn.multiplier')} htmlFor="service-burn-rate-threshold">
          <InputNumber
            id="service-burn-rate-threshold"
            value={draft.threshold}
            min={0}
            step={0.1}
            suffix="×"
            onChange={threshold => change({ ...draft, threshold })}
          />
        </Form.Item>
      </div>
      <div className={styles.metricCounters}>
        <BurnWindowField
          id="service-burn-rate-long"
          label={t('serviceMap.context.burn.longWindow')}
          value={draft.longMinutes}
          min={60}
          max={2880}
          change={longMinutes => change({ ...draft, longMinutes })}
        />
        <BurnWindowField
          id="service-burn-rate-short"
          label={t('serviceMap.context.burn.shortWindow')}
          value={draft.shortMinutes}
          min={1}
          max={2879}
          change={shortMinutes => change({ ...draft, shortMinutes })}
        />
      </div>
    </>
  );
}

function BurnWindowField({
  id,
  label,
  value,
  min,
  max,
  change
}: {
  id: string;
  label: string;
  value: number | null;
  min: number;
  max: number;
  change: (value: number | null) => void;
}) {
  return (
    <Form.Item label={label} htmlFor={id}>
      <InputNumber id={id} value={value} min={min} max={max} precision={0} onChange={change} />
    </Form.Item>
  );
}
