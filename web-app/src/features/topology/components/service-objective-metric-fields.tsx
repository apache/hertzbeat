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

import { Form, Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { metricSelection, type MetricSelectionDraft } from '../model/service-objective';

export function ObjectiveMetricFields({
  kind,
  draft,
  change
}: {
  kind: 'good' | 'bad' | 'slice';
  draft: MetricSelectionDraft;
  change: (value: MetricSelectionDraft) => void;
}) {
  const { t } = useTranslation();
  const id = 'service-slo-' + kind;
  const invalid = draft.metric !== '' && !metricSelection(draft);
  const metricLabel = kind === 'slice' ? 'sliceMetric' : kind + 'Counter';
  return (
    <div>
      <Form.Item label={t('serviceMap.context.' + metricLabel)} htmlFor={id + '-counter'} required>
        <Input
          id={id + '-counter'}
          value={draft.metric}
          onChange={event => change({ ...draft, metric: event.target.value })}
        />
      </Form.Item>
      <Form.Item
        label={t('serviceMap.context.' + kind + 'Labels')}
        htmlFor={id + '-labels'}
        validateStatus={invalid ? 'error' : ''}
        help={invalid ? t('serviceMap.context.counterInvalid') : undefined}
      >
        <Input.TextArea
          id={id + '-labels'}
          autoSize={{ minRows: 1, maxRows: 3 }}
          placeholder={t('serviceMap.context.counterLabelFormat')}
          value={draft.labels}
          onChange={event => change({ ...draft, labels: event.target.value })}
        />
      </Form.Item>
    </div>
  );
}
