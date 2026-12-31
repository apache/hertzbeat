/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useState } from 'react';
import { Input, Modal, Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { incidentSeverities, type IncidentSeverity } from '../model/metric-incident';

type Props = {
  caption: string;
  range: string;
  pending: boolean;
  error?: string | undefined;
  onCancel: () => void;
  onConfirm: (title: string, severity: IncidentSeverity) => void;
};
export function MetricIncidentForm({ caption, range, pending, error, onConfirm, onCancel }: Props) {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity>();
  return (
    <Modal
      open
      title={t('incident.declare')}
      okText={t('incident.declare')}
      cancelText={t('common.cancel')}
      onCancel={onCancel}
      closable={!pending}
      keyboard={!pending}
      maskClosable={!pending}
      cancelButtonProps={{ disabled: pending }}
      confirmLoading={pending}
      okButtonProps={{ disabled: !title.trim() || !severity }}
      onOk={() => {
        if (title.trim() && severity && !pending) onConfirm(title.trim(), severity);
      }}
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <p>
          {caption}
          <br />
          {range}
        </p>
        <label>
          {t('incident.name')}
          <Input
            autoFocus
            maxLength={120}
            disabled={pending}
            value={title}
            onChange={event => setTitle(event.target.value)}
          />
        </label>
        <label>
          {t('incident.severity')}
          <Select
            aria-label={t('incident.severity')}
            style={{ width: '100%' }}
            value={severity}
            disabled={pending}
            onChange={setSeverity}
            options={incidentSeverities.map(value => ({
              value,
              label: value === 'UNKNOWN' ? t('incident.unknown') : value
            }))}
          />
        </label>
        {error && <p role="alert">{t(error)}</p>}
      </Space>
    </Modal>
  );
}
