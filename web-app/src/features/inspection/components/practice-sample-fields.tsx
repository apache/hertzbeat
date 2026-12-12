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
import { Form, Input, Typography } from 'antd';
import { PracticeTour } from './practice-tour';
import { useTranslation } from 'react-i18next';

type Sample = { username: string; password: string };

export function PracticeSampleFields({ sample }: { sample: Sample }) {
  const { t } = useTranslation();
  return (
    <>
      <Form.Item
        name="name"
        label={t('inspection.practice.name')}
        rules={[{ required: true, whitespace: true, max: 100 }]}
      >
        <Input data-practice-field="name" maxLength={100} autoComplete="off" />
      </Form.Item>
      {(['username', 'password'] as const).map(field => (
        <Form.Item
          key={field}
          name={field}
          label={t('inspection.practice.' + field)}
          extra={
            <Typography.Text data-practice-example={field} copyable={{ text: sample[field] }}>
              {t('inspection.practice.example', { value: sample[field] })}
            </Typography.Text>
          }
          rules={[
            {
              validator: (_, value: unknown) =>
                value === sample[field]
                  ? Promise.resolve()
                  : Promise.reject(new Error(t('inspection.practice.sampleRequired')))
            }
          ]}
        >
          <Input
            data-practice-field={field}
            type={field === 'password' ? 'password' : 'text'}
            autoComplete={field === 'password' ? 'new-password' : 'off'}
          />
        </Form.Item>
      ))}
    </>
  );
}

export function PracticeAccountTour({
  creating,
  needsSelection,
  sample
}: {
  creating: boolean;
  needsSelection: boolean;
  sample: Sample;
}) {
  const { t } = useTranslation();
  const field =
    Form.useWatch((values: Partial<Sample & { name: string }>) => {
      if (values.name !== undefined && !values.name.trim()) return 'name';
      if (values.username !== sample.username) return 'username';
      if (values.password !== sample.password) return 'password';
      return 'save-account';
    }) ?? 'username';
  if (creating && field !== 'save-account') {
    const label = t('inspection.practice.' + field);
    return (
      <PracticeTour
        phase={0}
        step={field}
        description={field === 'name' ? label : t('inspection.practice.fieldHint', { value: sample[field] })}
      />
    );
  }
  if (creating || !needsSelection)
    return (
      <PracticeTour
        phase={0}
        step="save-account"
        placement="bottom"
        description={t('inspection.practice.accountConsent')}
      />
    );
  return (
    <PracticeTour
      phase={0}
      step="new-account"
      placement="bottom"
      description={t('inspection.practice.returningHint', { action: t('inspection.practice.newAccount') })}
    />
  );
}
