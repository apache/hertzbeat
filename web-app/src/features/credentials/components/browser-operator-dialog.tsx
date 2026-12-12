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
import type { ReactNode } from 'react';
import { Alert, Button, Modal, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { NekoViewer } from '@/platform/neko';
import type { BrowserOperatorState } from '../model/browser-session-contract';
import { BrowserOperatorSurface } from './browser-operator-surface';
export function BrowserOperatorDialog({
  state,
  title,
  description,
  approvals
}: {
  state: BrowserOperatorState;
  title?: string;
  description?: string;
  approvals?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      width={1180}
      title={title ?? t('sessions.operator')}
      onCancel={() => void state.cancel()}
      maskClosable={false}
      keyboard={false}
      destroyOnHidden
      footer={
        <Space>
          <Button loading={state.busy} onClick={() => void state.cancel()}>
            {t('common.cancel')}
          </Button>
          <Button type="primary" loading={state.busy} disabled={state.ended} onClick={() => void state.complete()}>
            {t('sessions.finish')}
          </Button>
        </Space>
      }
    >
      {description && <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>}
      {state.error && (
        <Alert
          type="error"
          showIcon
          message={t(`sessions.errors.${state.error}`, { defaultValue: t('sessions.errors.REQUEST_FAILED') })}
        />
      )}
      {approvals}
      {!state.ended && <OperatorSurface state={state} />}
    </Modal>
  );
}

function OperatorSurface({ state }: { state: BrowserOperatorState }) {
  const { t } = useTranslation();
  const { desktop, origin, image } = state.frame;
  if (desktop) {
    return (
      <>
        {origin && <Typography.Paragraph type="secondary">{origin}</Typography.Paragraph>}
        <div
          style={{
            display: 'flex',
            width: '100%',
            aspectRatio: `${desktop.width} / ${desktop.height}`,
            maxHeight: '65dvh'
          }}
        >
          <NekoViewer
            serverUrl={desktop.serverUrl}
            sessionId={desktop.sessionId}
            disabled={state.busy}
            refresh={state.refresh}
          />
        </div>
      </>
    );
  }
  if (image) {
    return (
      <BrowserOperatorSurface
        key={JSON.stringify([origin, state.frame.width, state.frame.height, state.busy])}
        image={image}
        origin={origin}
        width={state.frame.width ?? 1120}
        height={state.frame.height ?? 720}
        busy={state.busy}
        send={state.send}
      />
    );
  }
  return state.error ? (
    <Button disabled={state.busy} onClick={() => void state.refresh()}>
      {t('common.retry')}
    </Button>
  ) : (
    <Typography.Paragraph role="status">{t('common.loading')}</Typography.Paragraph>
  );
}
