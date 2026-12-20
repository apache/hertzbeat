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

import { Button, Checkbox, Form, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { GeneratedLogMetric } from '../model/log-generated-metric';

type Props = {
  metric?: GeneratedLogMetric | undefined;
  busy: boolean;
  save: (rule: GeneratedLogMetric) => void;
  cancel: () => void;
};

export function LogGeneratedMetricForm({ metric, busy, save, cancel }: Props) {
  const { t } = useTranslation();
  const [form] = Form.useForm<GeneratedLogMetric>();
  const measure = Form.useWatch('measure', form);
  return (
    <Form
      form={form}
      layout="vertical"
      disabled={busy}
      initialValues={metric ?? { enabled: true, groups: [], percentiles: false }}
      onFinish={value =>
        save({
          ...value,
          measure: value.measure?.trim() || null,
          percentiles: Boolean(value.measure?.trim() && value.percentiles)
        })
      }
    >
      <Form.Item
        name="name"
        label={t('explore.logGenerated.name')}
        rules={[
          { required: true, pattern: /^logs_[a-z][a-z0-9]*(_[a-z0-9]+)*$/, message: t('explore.logGenerated.naming') }
        ]}
      >
        <Input autoFocus={!metric} disabled={Boolean(metric)} maxLength={100} placeholder="logs_invoice_requests" />
      </Form.Item>
      <Form.Item name="query" label={t('explore.logGenerated.filter')} rules={[{ required: true, whitespace: true }]}>
        <Input autoFocus={Boolean(metric)} maxLength={1024} placeholder="service:invoice" />
      </Form.Item>
      <Form.Item name="measure" label={t('explore.logGenerated.measure')} extra={t('explore.logGenerated.outputs')}>
        <Input disabled={Boolean(metric)} placeholder="@duration" />
      </Form.Item>
      <Form.Item name="groups" label={t('explore.logGenerated.groups')}>
        <Select
          mode="tags"
          tokenSeparators={[',']}
          maxCount={4}
          open={false}
          placeholder="@region, resource.service.name"
        />
      </Form.Item>
      {measure && (
        <Form.Item name="percentiles" valuePropName="checked">
          <Checkbox>{t('explore.logGenerated.percentiles')}</Checkbox>
        </Form.Item>
      )}
      <Form.Item name="enabled" valuePropName="checked">
        <Checkbox>{t('explore.logGenerated.enabled')}</Checkbox>
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>
        {t('common.save')}
      </Button>
      <Button type="text" onClick={cancel}>
        {t('common.cancel')}
      </Button>
    </Form>
  );
}
