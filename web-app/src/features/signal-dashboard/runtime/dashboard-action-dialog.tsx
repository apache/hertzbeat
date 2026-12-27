/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ActionReceipt, ActionPreview } from '../api/dashboard-actions-api';
import { previewDashboardAction, sendDashboardAction } from '../api/dashboard-actions-api';
import type { RowRequest } from '../model/dashboard-http-action';

type DialogProps = { request: RowRequest; close: () => void; confirmMessage?: string | undefined };
export function RequestDialog({ request, close, confirmMessage }: DialogProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const dismiss = () => setOpen(false);
  const [preview, setPreview] = useState<ActionPreview>();
  const [receipt, setReceipt] = useState<ActionReceipt>();
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const test = 'action' in request;
  const actionName = t(
    preview ? (test ? 'signalDashboard.sendTest' : 'signalDashboard.executeAction') : 'signalDashboard.previewRequest'
  );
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
            <Button
              type="primary"
              aria-busy={pending}
              aria-label={actionName}
              loading={pending}
              onClick={() => void run()}
            >
              {actionName}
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
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (receipt) status.current?.focus();
  }, [receipt]);
  return (
    <>
      {preview ? (
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {[preview.method + ' ' + preview.url, JSON.stringify(preview.headers, null, 2), preview.body]
            .filter(Boolean)
            .join('\n')}
        </pre>
      ) : (
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(request.row, null, 2)}</pre>
      )}
      {receipt && (
        <div ref={status} tabIndex={-1} role="status">
          <strong>{'HTTP ' + receipt.status + ' · ' + receipt.elapsedMs + ' ms'}</strong>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {JSON.stringify(receipt.result, null, 2)}
          </pre>
        </div>
      )}
    </>
  );
}
