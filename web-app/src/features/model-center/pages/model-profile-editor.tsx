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

import { Alert, App, Button, Form, Input, Modal, Select } from 'antd';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { confirmUnsavedNavigation } from '@/shared/navigation/confirm-unsaved-navigation';
import type { ProfileWrite } from '../model/model-contract';
import { supportsProfileCapability, type ReturnTypeOfModelCenter } from '../model/model-center-view';
export function ModelProfileEditor({ controller }: { controller: ReturnTypeOfModelCenter }) {
  const { t } = useTranslation();
  const { editor, edit, providers, busy, publish, failed, errorCode, families } = controller;
  const { modal } = App.useApp();
  const formId = useId();
  const [form] = Form.useForm<ProfileWrite>();
  const capability = Form.useWatch('capability', form);
  const leave = (next: () => void | Promise<void>) => {
    if (busy) return;
    if (form.isFieldsTouched()) confirmUnsavedNavigation(modal, t, next);
    else void next();
  };
  return (
    <Modal
      open={editor !== undefined}
      closable={{ 'aria-label': t('common.cancel') }}
      title={t(editor ? 'modelCenter.revise' : 'modelCenter.create')}
      onCancel={() => leave(() => edit(undefined))}
      cancelText={t('common.cancel')}
      cancelButtonProps={{ disabled: busy }}
      okText={t('modelCenter.publish')}
      confirmLoading={busy}
      okButtonProps={{ htmlType: 'submit', form: formId, disabled: controller.needsLatest }}
      destroyOnHidden
    >
      {failed && (
        <Alert
          type="error"
          action={
            controller.needsLatest && (
              <Button size="small" disabled={busy} onClick={() => leave(controller.reloadEditor)}>
                {t('modelCenter.loadLatest')}
              </Button>
            )
          }
          message={t(`modelCenter.errors.${errorCode ?? 'REQUEST_FAILED'}`, { defaultValue: t('modelCenter.failed') })}
        />
      )}
      <Form
        initialValues={modelProfileDefaults(editor)}
        form={form}
        id={formId}
        layout="vertical"
        onValuesChange={(change: Partial<ProfileWrite>, values: ProfileWrite) => {
          if (!change.capability || !values.providerUid) return;
          const provider = providers.view?.providers.find(item => item.uid === values.providerUid);
          if (!provider || !supportsProfileCapability(provider, change.capability))
            form.setFieldValue('providerUid', undefined);
        }}
        onFinish={value => void publish(value)}
      >
        <ModelFields providers={providers} families={families} capability={capability} />
      </Form>
    </Modal>
  );
}

function modelProfileDefaults(editor: ReturnTypeOfModelCenter['editor']) {
  return editor
    ? {
        name: editor.name,
        providerUid: editor.providerUid,
        capability: editor.capability,
        modelFamily: editor.modelFamily
      }
    : { capability: 'LANGUAGE' };
}

function ModelFields({
  providers,
  families,
  capability
}: Pick<ReturnTypeOfModelCenter, 'providers' | 'families'> & { capability: ProfileWrite['capability'] | undefined }) {
  const { t } = useTranslation();
  const eligible = (providers.view?.providers ?? []).filter(provider =>
    supportsProfileCapability(provider, capability)
  );
  const unavailable = t(
    capability === 'VISION'
      ? 'modelCenter.errors.UNSUPPORTED_VISUAL_MODEL_ADAPTER'
      : 'modelCenter.errors.UNSUPPORTED_MODEL_PROVIDER'
  );
  return (
    <>
      <Form.Item
        name="providerUid"
        label={t('modelCenter.provider')}
        rules={[
          { required: true },
          {
            validator: (_, uid: string | undefined) =>
              !uid || eligible.some(provider => provider.uid === uid)
                ? Promise.resolve()
                : Promise.reject(new Error(unavailable))
          }
        ]}
      >
        <Select
          notFoundContent={unavailable}
          options={eligible.map(provider => ({
            value: provider.uid,
            label: `${provider.model} · ${provider.baseUrl ?? provider.type}`
          }))}
        />
      </Form.Item>
      <Form.Item name="name" label={t('modelCenter.name')} rules={[{ required: true, whitespace: true, max: 100 }]}>
        <Input />
      </Form.Item>
      <Form.Item name="capability" label={t('modelCenter.capability')} rules={[{ required: true }]}>
        <Select
          options={['LANGUAGE', 'VISION'].map(value => ({
            value,
            label: t(`modelCenter.${value.toLowerCase()}`)
          }))}
        />
      </Form.Item>
      {capability === 'VISION' && <VisualFamilyField families={families} />}
    </>
  );
}

function VisualFamilyField({ families }: Pick<ReturnTypeOfModelCenter, 'families'>) {
  const { t } = useTranslation();
  return (
    <Form.Item
      name="modelFamily"
      label={t('browserModel.modelFamily')}
      rules={[{ required: true }]}
      extra={
        families.isError && (
          <Alert
            type="error"
            message={t('modelCenter.familiesUnavailable')}
            action={<Button onClick={() => void families.refetch()}>{t('common.retry')}</Button>}
          />
        )
      }
    >
      <Select
        showSearch
        loading={families.isPending}
        options={(families.data ?? []).map(value => ({ value, label: value }))}
      />
    </Form.Item>
  );
}
