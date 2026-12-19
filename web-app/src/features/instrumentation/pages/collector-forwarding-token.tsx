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
import { Alert, Button, Modal, Select, Typography } from 'antd';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { accessTokenExpirationDefinitions } from '@/shared/access-token/access-token-generation-model';

import styles from '../components/instrumentation-configure.module.css';
import { IssuedToken } from '../components/issued-token';
import { useCollectorForwardingToken, useForwardingTarget } from '../controller/use-collector-forwarding-token';
import type { IntakeProfile } from '../model/instrumentation-v2-contract';

export function CollectorForwardingToken({ profile }: { profile: IntakeProfile | undefined }) {
  const target = useForwardingTarget(profile);
  return target ? (
    <ForwardingAction key={target.owner} collectorId={target.collectorId} workspaceId={target.workspaceId} />
  ) : null;
}

type ForwardingTarget = { collectorId: string; workspaceId: string };

function ForwardingAction(props: ForwardingTarget) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <>
      <Button ref={trigger} onClick={() => setOpen(true)}>
        {t('instrumentation.token.forwardingTitle')}
      </Button>
      {open && <ForwardingDialog {...props} close={close} />}
    </>
  );
}

function ForwardingDialog({ collectorId, workspaceId, close }: ForwardingTarget & { close: () => void }) {
  const { t } = useTranslation();
  const action = useCollectorForwardingToken(collectorId, workspaceId);
  const locked = Boolean(action.token) || action.pending;
  return (
    <Modal
      open
      title={t('instrumentation.token.forwardingTitle')}
      closable={!locked}
      keyboard={!locked}
      maskClosable={false}
      cancelButtonProps={{ disabled: locked }}
      onCancel={() => {
        if (!locked) close();
      }}
      onOk={() => void action.generate()}
      okText={t('instrumentation.token.generate')}
      confirmLoading={action.pending}
      footer={action.token ? null : undefined}
    >
      <div className={styles.tokenForm}>
        <Typography.Text>
          {t('instrumentation.v2.guided.collectorId')} <code>{collectorId}</code>
        </Typography.Text>
        <Alert type="info" message={t('instrumentation.token.forwardingHelp')} showIcon />
        {action.error && <Alert type="error" showIcon message={t('instrumentation.token.generateError')} />}
        {action.token ? (
          <IssuedToken token={action.token} onAcknowledged={close} />
        ) : (
          <label>
            <Typography.Text strong>{t('instrumentation.token.expires')}</Typography.Text>
            <Select
              aria-label={t('instrumentation.token.expires')}
              disabled={action.pending}
              value={action.expiry}
              options={accessTokenExpirationDefinitions.map(option => ({
                value: option.value,
                label: t(option.labelKey)
              }))}
              onChange={action.setExpiry}
            />
          </label>
        )}
      </div>
    </Modal>
  );
}
