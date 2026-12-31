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

import { Alert, Button, Modal, Space } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DecisionList, DependencyFields } from '../components/service-dependency-fields';
import { useDependencyForm } from '../controller/use-dependency-form';
import { useDependencyOperator } from '../controller/use-service-dependency-decisions';
import type { ServiceDependencyProps } from '../model/service-dependency';

export type { ServiceDependencyProps } from '../model/service-dependency';

export function ServiceDependencyAction(props: ServiceDependencyProps) {
  const operator = useDependencyOperator();
  if (!operator) return null;
  return <DependencyAction key={JSON.stringify([operator, props])} {...props} operator={operator} />;
}

function DependencyAction(props: ServiceDependencyProps & { operator: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        {t(props.edge ? 'catalogDependency.correct' : 'catalogDependency.manage')}
      </Button>
      {open && <DependencyForm {...props} close={() => setOpen(false)} />}
    </>
  );
}

function DependencyForm(props: ServiceDependencyProps & { operator: string; close: () => void }) {
  const { scope, sourceEntityId, edge, close } = props;
  const { t } = useTranslation();
  const state = useDependencyForm(props);
  const { write } = state;
  return (
    <Modal
      open
      title={t(edge ? 'catalogDependency.correct' : 'catalogDependency.manage')}
      onCancel={close}
      closable={!write.isPending}
      maskClosable={!write.isPending}
      keyboard={!write.isPending}
      footer={<DependencyFooter props={props} state={state} />}
    >
      <p>
        {[scope.serviceNamespace, scope.serviceName].filter(Boolean).join(' / ')}
        {edge && ' → ' + edge.peer}
      </p>
      <DependencyFields {...props} state={state} />
      <DependencyNotices state={state} />
      <DecisionList state={state} sourceName={scope.serviceName} />
      <DependencyEmptyNotice edge={edge} sourceEntityId={sourceEntityId} state={state} />
    </Modal>
  );
}

function DependencyFooter({
  props,
  state
}: {
  props: ServiceDependencyProps & { operator: string; close: () => void };
  state: ReturnType<typeof useDependencyForm>;
}) {
  const { t } = useTranslation();
  const { apply, canChoose, read, requiresReview, target, write } = state;
  return (
    <Space wrap>
      <Button onClick={props.close} disabled={write.isPending}>
        {t('common.cancel')}
      </Button>
      {(props.edge || props.sourceEntityId) && (
        <Button
          type="primary"
          onClick={apply}
          loading={write.isPending && !write.isError}
          disabled={!read.data || requiresReview || (canChoose && (!target || target === props.sourceEntityId))}
        >
          {t(props.edge ? 'common.confirm' : 'catalogDependency.add')}
        </Button>
      )}
    </Space>
  );
}

function DependencyNotices({ state }: { state: ReturnType<typeof useDependencyForm> }) {
  const { t } = useTranslation();
  const { choices, read, write } = state;
  if (!(read.isError || write.isError || choices.failed)) return null;
  const retry = () => {
    if (read.isError) void read.refetch();
    if (choices.failed) choices.refetch();
  };
  return (
    <Alert
      type="error"
      showIcon
      message={t('catalogDependency.failed')}
      action={read.isError || choices.failed ? <Button onClick={retry}>{t('common.refresh')}</Button> : undefined}
    />
  );
}

function DependencyEmptyNotice({
  edge,
  sourceEntityId,
  state
}: {
  edge: ServiceDependencyProps['edge'];
  sourceEntityId: number | undefined;
  state: ReturnType<typeof useDependencyForm>;
}) {
  const { t } = useTranslation();
  const { read } = state;
  if (!read.isSuccess || read.data.length || edge || sourceEntityId) return null;
  return <p>{t('catalogDependency.empty')}</p>;
}
