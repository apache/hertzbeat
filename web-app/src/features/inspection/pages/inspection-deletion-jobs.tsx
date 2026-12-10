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
import { Alert, Button, List } from 'antd';
import { useTranslation } from 'react-i18next';
import { useDeletionJobs } from '../controller/use-workflow-maintenance';
export function InspectionDeletionJobs() {
  const { t } = useTranslation();
  const m = useDeletionJobs();
  if (m.jobs.isError) return <Alert type="error" message={t('inspection.maintenance.jobsFailed')} />;
  if (!m.jobs.data?.length) return null;
  return (
    <section aria-label={t('inspection.maintenance.pending')}>
      <h3>{t('inspection.maintenance.pending')}</h3>
      {m.failed && <Alert type="error" message={t('inspection.maintenance.failed')} />}
      <List
        dataSource={m.jobs.data}
        renderItem={job => (
          <List.Item
            actions={[
              <Button key="retry" loading={m.busy} onClick={() => void m.retry(job.id)}>
                {t('common.retry')}
              </Button>
            ]}
          >
            {t(job.state === 'PREPARED' ? 'inspection.maintenance.prepared' : 'inspection.maintenance.filesPending')} ·{' '}
            {job.id}
          </List.Item>
        )}
      />
    </section>
  );
}
