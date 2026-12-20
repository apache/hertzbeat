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

import { Alert, Button, List, Modal, Spin } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLogGeneratedMetrics } from '../controller/use-log-generated-metrics';
import { LogGeneratedMetricForm } from '../components/log-generated-metric-form';

export function LogGeneratedMetricsAction({ canWrite, source }: { canWrite: boolean; source?: string | undefined }) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  if (!canWrite || source === 'self') return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t('explore.logGenerated.title')}</Button>
      {open && <LogMetricsDialog close={() => setOpen(false)} />}
    </>
  );
}

function LogMetricsDialog({ close }: { close: () => void }) {
  const { t } = useTranslation();
  const model = useLogGeneratedMetrics();
  return (
    <Modal
      open
      title={t('explore.logGenerated.title')}
      footer={null}
      onCancel={() => {
        if (!model.busy) close();
      }}
    >
      {model.errorKey && (
        <Alert
          type="error"
          showIcon
          message={t(model.errorKey)}
          action={<Button onClick={model.reload}>{t('common.refresh')}</Button>}
        />
      )}
      {model.pending && <Spin />}
      {model.edit && (
        <LogGeneratedMetricForm metric={model.edit.metric} busy={model.busy} cancel={model.cancel} save={model.save} />
      )}
      {!model.edit && model.rules && (
        <>
          <Button onClick={() => model.begin()}>{t('explore.logGenerated.create')}</Button>
          <List
            dataSource={model.rules}
            locale={{ emptyText: t('explore.logGenerated.empty') }}
            renderItem={metric => (
              <List.Item
                actions={[
                  <Button type="link" key="edit" onClick={() => model.begin(metric)}>
                    {t('common.edit')}
                  </Button>
                ]}
              >
                <div>
                  <strong>{metric.name}</strong>
                  {!metric.enabled && ' · ' + t('explore.logGenerated.paused')}
                  <br />
                  <code>{metric.query}</code>
                </div>
              </List.Item>
            )}
          />
        </>
      )}
    </Modal>
  );
}
