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
import { Alert, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { useInspectionMailReceivers } from '../controller/use-inspection-mail-receivers';
import { NodeField } from './inspection-node-fields';
import { stopCanvasEvent } from './node-field-values';

export function MailNodeFields({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const receivers = useInspectionMailReceivers();
  return (
    <div onMouseDown={stopCanvasEvent} onClick={stopCanvasEvent}>
      <NodeField label={t('inspection.workflow.delivery')} required>
        <Select
          aria-label={t('inspection.workflow.delivery')}
          style={{ width: '100%' }}
          value={data.delivery === 'notification' ? 'notification' : 'test'}
          onChange={delivery => update({ delivery })}
          options={[
            { value: 'test', label: t('inspection.workflow.localSmtp') },
            { value: 'notification', label: t('inspection.workflow.noticeChannel') }
          ]}
        />
      </NodeField>
      <NodeField label={t('inspection.workflow.receiver')} required={data.delivery === 'notification'}>
        <Select
          aria-label={t('inspection.workflow.receiver')}
          style={{ width: '100%' }}
          allowClear
          value={typeof data.receiverId === 'number' ? data.receiverId : undefined}
          loading={receivers.isPending}
          options={(receivers.data ?? []).map(receiver => ({ label: receiver.name, value: receiver.id }))}
          onChange={receiverId => update({ receiverId: receiverId ?? 0 })}
        />
      </NodeField>
      {receivers.isError && <Alert type="error" message={t('inspection.loadFailed')} />}
      <p className="inspection-flow__node-subtitle">{t('inspection.workflow.smtpHelp')}</p>
    </div>
  );
}
