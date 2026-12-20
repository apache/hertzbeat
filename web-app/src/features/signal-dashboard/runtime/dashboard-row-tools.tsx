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

import { useRef, useState } from 'react';
import { Button, Modal, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { buildExplorePath } from '@/features/explore';
import type { DashboardActions, RowRequest } from '../model/dashboard-http-action';
import type { ActionReceipt, ActionPreview } from '../api/dashboard-actions-api';
import { previewDashboardAction, sendDashboardAction } from '../api/dashboard-actions-api';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';

type Props = { props: DashboardPanelRuntimeProps; selection: unknown[] };
function rowFields(selected: unknown): RowRequest['row'] {
  const scalar = (value: unknown) =>
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value));
  const record = (v: unknown): Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : {};
  const item = record(selected);
  return Object.fromEntries(
    Object.entries({ ...record(item.labels), ...item }).filter(
      (pair): pair is [string, string | number | boolean | null] => scalar(pair[1])
    )
  );
}
function maySend(policy: DashboardPanelRuntimeProps['rowAccess']) {
  return policy?.canWrite && (policy.editing || policy.revision != null);
}
export function DashboardRowTools({ props, selection }: Props) {
  const { t } = useTranslation();
  const [request, setRequest] = useState<RowRequest>();
  const row = rowFields(selection[0]);
  const configured = (props.panel.spec.plugin.spec as { actions?: DashboardActions }).actions;
  const policy = props.rowAccess;
  const actions = configured?.enabled === false ? [] : (configured?.actionsList ?? []);
  if (selection.length !== 1) return <small role="status">{t('signalDashboard.selectOneRow')}</small>;
  const choose = (index: number) => {
    if (!policy?.canWrite) return;
    if (policy.editing) setRequest({ action: actions[index]!, row });
    else if (policy.revision != null)
      setRequest({
        dashboardKey: policy.key,
        revision: policy.revision,
        panelId: props.panelId,
        actionIndex: index,
        row
      });
  };
  return (
    <>
      <Space size={4} wrap>
        <details>
          <summary>{t('signalDashboard.originalValues')}</summary>
          <pre>{JSON.stringify(row, null, 2)}</pre>
        </details>
        <RowLinks row={row} props={props} />
        {maySend(policy) &&
          actions.map(
            (action, i) =>
              action.enabled !== false && (
                <Button size="small" key={i} onClick={() => choose(i)}>
                  {action.name}
                </Button>
              )
          )}
      </Space>
      {request && (
        <RequestDialog
          request={request}
          confirmMessage={('action' in request ? request.action : actions[request.actionIndex])?.confirmMessage}
          close={() => setRequest(undefined)}
        />
      )}
    </>
  );
}
function RowLinks({ row, props }: { row: RowRequest['row']; props: DashboardPanelRuntimeProps }) {
  const { t } = useTranslation();
  const monitor = String(row.hertzbeat_monitor_id ?? row.monitorId ?? '');
  const trace = row.trace_id ?? row.traceId;
  const log = row.logRecordUid ?? row['attribute.hertzbeat.log_uid'];
  const time = {
    timeRange: 'last-30m' as const,
    start: props.timeWindow.from,
    end: props.timeWindow.to,
    timeZone: props.timeZone ?? 'UTC'
  };
  return (
    <>
      {/^[1-9]\d{0,15}$/u.test(monitor) && <a href={'/monitors/' + monitor}>{t('signalDashboard.openMonitor')}</a>}
      {typeof log === 'string' && log && (
        <a href={buildExplorePath({ ...time, signal: 'logs', logRecordUid: log })}>{t('signalDashboard.openLog')}</a>
      )}
      {typeof trace === 'string' && trace && (
        <a href={buildExplorePath({ ...time, signal: 'traces', traceId: trace })}>{t('signalDashboard.openTrace')}</a>
      )}
    </>
  );
}
function RequestDialog({
  request,
  close,
  confirmMessage
}: {
  request: RowRequest;
  close: () => void;
  confirmMessage?: string | undefined;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const dismiss = () => setOpen(false);
  const [preview, setPreview] = useState<ActionPreview>();
  const [receipt, setReceipt] = useState<ActionReceipt>();
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const test = 'action' in request;
  const run = async () => {
    if (busy.current || receipt) return;
    busy.current = true;
    setPending(true);
    setFailure('');
    try {
      if (preview) setReceipt(await sendDashboardAction(request));
      else setPreview(await previewDashboardAction(request));
    } catch {
      setFailure(t(preview ? 'signalDashboard.sendFailed' : 'signalDashboard.previewFailed'));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  return (
    <Modal
      open={open}
      afterClose={close}
      title={t('signalDashboard.httpAction')}
      onCancel={dismiss}
      footer={
        <Space>
          <Button onClick={dismiss}>{t('common.close')}</Button>
          {!receipt && (
            <Button type="primary" loading={pending} onClick={() => void run()}>
              {t(
                preview
                  ? test
                    ? 'signalDashboard.sendTest'
                    : 'signalDashboard.executeAction'
                  : 'signalDashboard.previewRequest'
              )}
            </Button>
          )}
        </Space>
      }
    >
      {preview && !receipt && confirmMessage && <p>{confirmMessage}</p>}
      <RequestDetails {...{ preview, receipt, request }} />
      {failure && <p role="alert">{failure}</p>}
    </Modal>
  );
}

function RequestDetails({
  preview,
  receipt,
  request
}: {
  preview: ActionPreview | undefined;
  receipt: ActionReceipt | undefined;
  request: RowRequest;
}) {
  return (
    <>
      {preview ? (
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {[preview.method + ' ' + preview.url, JSON.stringify(preview.headers, null, 2), preview.body]
            .filter(Boolean)
            .join('\n')}
        </pre>
      ) : (
        <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(request.row, null, 2)}</pre>
      )}
      {receipt && (
        <div role="status">
          <strong>{'HTTP ' + receipt.status + ' · ' + receipt.elapsedMs + ' ms'}</strong>
          <pre>{JSON.stringify(receipt.result, null, 2)}</pre>
        </div>
      )}
    </>
  );
}
