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
import styles from './service-context.module.css';

export function MonitorObjectiveField({
  choices,
  selected,
  change
}: {
  choices: MonitorObjectiveChoices;
  selected: string[];
  change: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <Form.Item
      label={t('serviceMap.context.boundMonitors')}
      htmlFor="service-slo-monitors"
      required
      validateStatus={choices.failed ? 'error' : ''}
      help={choices.failed ? t('common.unavailable') : undefined}
    >
      <Select<string[]>
        id="service-slo-monitors"
        mode="multiple"
        maxCount={20}
        value={selected}
        showSearch
        filterOption={false}
        onSearch={choices.search}
        loading={choices.loading}
        classNames={{ popup: { root: styles.componentMenu ?? '' } }}
        popupMatchSelectWidth={false}
        notFoundContent={choices.loading ? null : t('serviceMap.context.noMatchingMonitors')}
        options={choices.options}
        onChange={change}
      />
    </Form.Item>
  );
}
