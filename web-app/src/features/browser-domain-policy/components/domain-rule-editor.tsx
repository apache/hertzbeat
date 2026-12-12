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
import { Alert, Form, Input, Modal, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { canonicalDomainOrigin, domainFailureKey } from '../model/domain-policy';
import type { DomainFailure, DomainRule, DomainRuleEditor as Editor } from '../model/domain-policy';

export function DomainRuleEditor({
  value,
  busy,
  error,
  close,
  save
}: {
  value: Editor;
  busy: boolean;
  error: DomainFailure | undefined;
  close: () => void;
  save: (rule: DomainRule) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [form] = Form.useForm<DomainRule>();
  return (
    <Modal
      open
      title={t(value.existing ? 'browserDomain.rules.edit' : 'browserDomain.rules.add')}
      onCancel={close}
      cancelButtonProps={{ disabled: busy }}
      confirmLoading={busy}
      okText={t('common.save')}
      cancelText={t('common.cancel')}
      okButtonProps={{ disabled: error?.kind === 'conflict' }}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      {error && (
        <Alert
          type="error"
          message={t(error.kind === 'conflict' ? 'browserDomain.rules.editConflict' : domainFailureKey(error))}
        />
      )}
      <Form<DomainRule>
        form={form}
        layout="vertical"
        initialValues={{ origin: value.origin, decision: value.decision }}
        onFinish={rule => void save(rule)}
        disabled={busy}
      >
        <Form.Item name="origin" label={t('browserDomain.origin')} rules={domainOriginRules(t)}>
          <Input autoComplete="off" maxLength={1024} disabled={value.existing || busy} />
        </Form.Item>
        <Form.Item name="decision" label={t('browserDomain.decision')} rules={[{ required: true }]}>
          <Select
            options={[
              { value: 'ALLOW', label: t('browserDomain.allow') },
              { value: 'DENY', label: t('browserDomain.deny') }
            ]}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function domainOriginRules(t: TFunction) {
  return [
    { required: true, message: t('browserDomain.errors.invalid') },
    {
      validator: (_: unknown, origin: unknown) =>
        typeof origin === 'string' && canonicalDomainOrigin(origin)
          ? Promise.resolve()
          : Promise.reject(new Error(t('browserDomain.errors.invalid')))
    }
  ];
}
