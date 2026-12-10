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
import { useContext } from 'react';
import { Alert, Button, Select, Space, Typography } from 'antd';
import { useCurrentEntity } from '@flowgram.ai/free-layout-editor';
import { useTranslation } from 'react-i18next';
import {
  BrowserOperatorPanel,
  useBrowserSessionCatalog,
  useBrowserSessionLauncher,
  type BrowserSession
} from '@/features/credentials';
import { ResourceNavigationContext } from './resource-navigation-context';
import { NodeField } from './node-field';
import { safeText, stopCanvasEvent } from './node-field-values';
export function BrowserSessionField({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (value: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const query = useBrowserSessionCatalog();
  const navigation = useContext(ResourceNavigationContext);
  const node = useCurrentEntity();
  const reference = safeText(data.sessionRef);
  const selected = query.data?.sessions.find(v => v.id === reference);
  const matches = (origin: string) => {
    try {
      return new URL(origin).origin === new URL(safeText(data.targetUrl)).origin;
    } catch {
      return false;
    }
  };
  return (
    <Space direction="vertical" className="inspection-flow__node-fields" onMouseDown={stopCanvasEvent}>
      <NodeField label={t('sessions.reference')}>
        <Select
          aria-label={t('sessions.reference')}
          allowClear
          style={{ width: '100%' }}
          loading={query.isPending}
          value={reference || undefined}
          placeholder={t('sessions.optional')}
          options={(query.data?.sessions ?? []).map(v => ({
            value: v.id,
            label: v.name,
            disabled: v.status === 'REVOKED' || !matches(v.targetOrigin)
          }))}
          onChange={value => update({ sessionRef: value ?? '' })}
          notFoundContent={t('sessions.empty')}
        />
      </NodeField>
      {selected && (
        <ManualBrowserSession
          key={`${selected.id}:${safeText(data.targetUrl)}`}
          session={selected}
          matchesTarget={matches(selected.targetOrigin)}
          encryptionReady={Boolean(query.data?.encryptionReady)}
          catalogFailed={query.isError}
          onClose={() => void query.refetch()}
        />
      )}
      {selected?.status === 'AUTH_REQUIRED' && <Alert type="warning" message={t('sessions.status.AUTH_REQUIRED')} />}
      {query.isError && <Alert type="error" message={t('sessions.errors.REQUEST_FAILED')} />}
      {navigation?.openSessions && (
        <Button type="link" size="small" onClick={() => navigation.openSessions?.(node.id)}>
          {t('sessions.configure')}
        </Button>
      )}
    </Space>
  );
}

function ManualBrowserSession({
  session,
  matchesTarget,
  encryptionReady,
  catalogFailed,
  onClose
}: {
  session: BrowserSession;
  matchesTarget: boolean;
  encryptionReady: boolean;
  catalogFailed: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const launcher = useBrowserSessionLauncher(session.id);
  const disabled = session.status === 'REVOKED' || !matchesTarget || !encryptionReady || catalogFailed;
  const close = () => {
    launcher.close();
    onClose();
  };
  return (
    <>
      <Button
        aria-label={t('sessions.manualBrowser.open')}
        disabled={disabled}
        loading={launcher.busy}
        onClick={() => void launcher.open()}
      >
        {t('sessions.manualBrowser.open')}
      </Button>
      <Typography.Text type="secondary">{t('sessions.manualBrowser.hint')}</Typography.Text>
      {launcher.error && (
        <Alert
          type="error"
          showIcon
          message={t(`sessions.errors.${launcher.error}`, { defaultValue: t('sessions.errors.REQUEST_FAILED') })}
        />
      )}
      {launcher.operator && (
        <BrowserOperatorPanel
          id={launcher.operator.id}
          close={close}
          title={t('sessions.manualBrowser.open')}
          description={t('sessions.manualBrowser.hint')}
        />
      )}
    </>
  );
}
