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

import { Alert, Button, Form, Modal, Select, Space, Descriptions } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RegistrationStatusTag } from '@/features/entity/catalog';
import { useAssignmentOwner, useServiceAssignment, type AssignmentScope } from '../controller/use-service-assignment';
type AssignmentProps = { scope: AssignmentScope; current?: string | undefined; conflict?: boolean | undefined };
export function ServiceAssignmentAction(props: AssignmentProps) {
  const { t } = useTranslation();
  const owner = useAssignmentOwner(props.scope);
  const [active, setActive] = useState<string>();
  if (!owner) return null;
  return (
    <>
      <Button onClick={() => setActive(owner)}>{t('serviceAssignment.action')}</Button>
      {active === owner && <AssignmentDialog key={owner} {...props} owner={owner} close={() => setActive(undefined)} />}
    </>
  );
}

function AssignmentDialog({
  scope,
  current,
  conflict,
  owner,
  close
}: AssignmentProps & { owner: string; close: () => void }) {
  const { t } = useTranslation();
  const state = useServiceAssignment(scope, owner, close);
  const { save, decision, id, changed, selected, choices } = state;
  return (
    <Modal
      open
      title={t('serviceAssignment.action')}
      onCancel={close}
      closable={!save.isPending}
      keyboard={!save.isPending}
      maskClosable={!save.isPending}
      footer={
        <Space wrap>
          <Button onClick={close} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            type="primary"
            disabled={!decision.data || !changed || (selected === 'assigned' && !id)}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('common.confirm')}
          </Button>
        </Space>
      }
    >
      <p>
        {t('serviceAssignment.scope', {
          service: [scope.serviceNamespace, scope.serviceName].filter(Boolean).join(' / ')
        })}
      </p>
      {decision.data?.mode === 'missing' ? (
        <Alert type="warning" showIcon message={t('serviceAssignment.missing')} />
      ) : (
        <AssignmentSummary scope={scope} current={current} conflict={conflict} />
      )}
      {(save.isError || decision.isError || choices.failed) && (
        <Alert type="error" showIcon message={t('serviceAssignment.failed')} />
      )}
      <AssignmentFields state={state} />
    </Modal>
  );
}
function AssignmentSummary({ scope, current, conflict }: AssignmentProps) {
  const { t } = useTranslation();
  return (
    <Descriptions
      size="small"
      column={1}
      items={[
        {
          key: 'name',
          label: <span title="service.name">{t('instrumentation.field.serviceName')}</span>,
          children: scope.serviceName
        },
        {
          key: 'ns',
          label: <span title="service.namespace">{t('instrumentation.field.serviceNamespace')}</span>,
          children: scope.serviceNamespace || '—'
        },
        {
          key: 'env',
          label: <span title="deployment.environment.name">{t('instrumentation.field.serviceEnvironment')}</span>,
          children: scope.environment || '—'
        },
        {
          key: 'record',
          label: t('serviceAssignment.target'),
          children: current ?? (conflict ? <RegistrationStatusTag status="conflict" /> : '—')
        }
      ]}
    />
  );
}

function AssignmentFields({ state }: { state: ReturnType<typeof useServiceAssignment> }) {
  const { t } = useTranslation();
  const { choices, selected, decision, save, id, setMode, setTarget } = state;
  return (
    <Form layout="vertical" disabled={save.isPending || !decision.data}>
      <Form.Item label={t('serviceAssignment.mode')} htmlFor="service-assignment-mode">
        <Select
          id="service-assignment-mode"
          value={selected}
          onChange={setMode}
          loading={decision.isPending}
          options={(['automatic', 'assigned', 'detached'] as const).map(value => ({
            value,
            label: t('serviceAssignment.' + value)
          }))}
        />
      </Form.Item>
      {selected === 'assigned' && (
        <Form.Item label={t('serviceAssignment.target')} htmlFor="service-assignment-target">
          <Select
            id="service-assignment-target"
            showSearch
            filterOption={false}
            onSearch={choices.search}
            value={id ?? undefined}
            onChange={setTarget}
            loading={choices.loading}
            options={choices.options}
          />
        </Form.Item>
      )}
    </Form>
  );
}
