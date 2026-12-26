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

import { Form, Modal, Select } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MapSettings, MonitorObjectiveChoices } from '../model/service-context';
import { burnRateSettings, eligibleBurnTargets, type BurnRateDraft } from '../model/service-burn-rate';
import { objectiveDraft, objectiveSettings } from '../model/service-objective-draft';
import { ObjectiveFields } from './service-objective-fields';
import { ServiceBurnRateFields } from './service-burn-rate-fields';
import styles from './service-context.module.css';

type Props = {
  initial: MapSettings;
  monitorChoices: MonitorObjectiveChoices;
  options: { value: string; label: string }[];
  optionsFailed: boolean;
  loading: boolean;
  failure: boolean;
  conflict: boolean;
  saving: boolean;
  close: () => void;
  save: (value: MapSettings) => void;
};

export function ServiceContextSettings(props: Props) {
  const { initial, saving, conflict, close, save } = props;
  const { t } = useTranslation();
  const [base] = useState(initial);
  const [component, setComponent] = useState<string | null>(base.componentId);
  const [draft, setDraft] = useState(() => objectiveDraft(base));
  const [burn, setBurn] = useState<BurnRateDraft | undefined>(base.burnRate ?? undefined);
  const objective = objectiveSettings(draft);
  const burnTargets = eligibleBurnTargets(draft);
  const burnRate = burnRateSettings(burn, burnTargets);
  return (
    <Modal
      open
      centered
      classNames={{ body: styles.settingsBody ?? '' }}
      title={t('serviceMap.context.settings')}
      onCancel={close}
      closable={!saving}
      cancelButtonProps={{ disabled: saving }}
      maskClosable={!saving}
      keyboard={!saving}
      confirmLoading={saving}
      okText={t('common.save')}
      okButtonProps={{ disabled: objective === null || burnRate === null || conflict }}
      onOk={() => {
        if (objective && burnRate !== null)
          save({ revision: base.revision, componentId: component, burnRate, ...objective });
      }}
    >
      <Form layout="vertical" className={styles.settingsForm}>
        <ObjectiveFields draft={draft} change={setDraft} monitorChoices={props.monitorChoices} />
        <ServiceBurnRateFields
          targets={burnTargets}
          draft={burn}
          initial={base.burnRate}
          invalid={burnRate === null}
          change={setBurn}
        />
        <StatusComponentField
          component={component}
          options={props.options}
          optionsFailed={props.optionsFailed}
          loading={props.loading}
          change={setComponent}
        />
        {props.failure && <p role="alert">{t(conflict ? 'serviceMap.context.conflict' : 'common.unavailable')}</p>}
      </Form>
    </Modal>
  );
}

function StatusComponentField({
  component,
  options,
  loading,
  optionsFailed,
  change
}: Pick<Props, 'options' | 'loading' | 'optionsFailed'> & {
  component: string | null;
  change: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Form.Item label={t('serviceMap.context.component')} htmlFor="service-incident-component">
        <Select
          id="service-incident-component"
          allowClear
          showSearch
          optionFilterProp="label"
          popupMatchSelectWidth={false}
          classNames={{ popup: { root: styles.componentMenu ?? '' } }}
          loading={loading}
          value={component}
          options={options}
          disabled={optionsFailed}
          onChange={value => change(value ?? null)}
        />
      </Form.Item>
      {optionsFailed && <p role="alert">{t('serviceMap.context.componentError')}</p>}
    </>
  );
}
