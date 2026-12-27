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

import { Form, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { MonitorObjectiveChoices } from '../model/service-context';
import type { ObjectiveDraft } from '../model/service-objective-draft';
import { MonitorObjectiveField } from './service-monitor-objective-field';
import { ObjectiveMetricFields } from './service-objective-metric-fields';
import { TimeSliceFields } from './service-time-slice-fields';
import { ObjectiveTargets } from './service-objective-targets';
import styles from './service-context.module.css';

export function ObjectiveFields({
  draft,
  change,
  monitorChoices
}: {
  draft: ObjectiveDraft;
  change: (value: ObjectiveDraft) => void;
  monitorChoices: MonitorObjectiveChoices;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Form.Item label={t('serviceMap.context.measurementSource')} htmlFor="service-slo-mode">
        <Select<ObjectiveDraft['mode']>
          id="service-slo-mode"
          value={draft.mode}
          onChange={mode => change({ ...draft, mode })}
          options={[
            { value: 'REQUESTS', label: t('serviceMap.context.observedRequests') },
            { value: 'METRIC', label: t('serviceMap.context.metricEvents') },
            { value: 'MONITOR', label: t('serviceMap.context.monitorUptime') },
            { value: 'TIME_SLICE', label: t('serviceMap.context.timeSlice') }
          ]}
        />
      </Form.Item>
      {draft.mode === 'METRIC' && (
        <div className={styles.metricCounters}>
          <ObjectiveMetricFields kind="good" draft={draft.good} change={good => change({ ...draft, good })} />
          <ObjectiveMetricFields kind="bad" draft={draft.bad} change={bad => change({ ...draft, bad })} />
        </div>
      )}
      {draft.mode === 'MONITOR' && (
        <MonitorObjectiveField
          choices={monitorChoices}
          selected={draft.monitorIds}
          change={monitorIds => change({ ...draft, monitorIds })}
        />
      )}
      {draft.mode === 'TIME_SLICE' && (
        <TimeSliceFields slice={draft.slice} change={slice => change({ ...draft, slice })} />
      )}
      <ObjectiveTargets draft={draft} change={change} />
    </>
  );
}
