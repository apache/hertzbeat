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

import { Input, InputNumber } from 'antd';
import { useTranslation } from 'react-i18next';
import type { HertzBeatDashboardDocument } from '@/platform/perses';
import styles from './signal-dashboard.module.css';

export function PanelContextFields({
  query,
  change
}: {
  query: HertzBeatDashboardDocument['spec']['panels'][string]['spec']['queries'][0]['spec']['plugin']['spec']['query'];
  change: (patch: Record<string, unknown>, section?: 'metric' | 'context') => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {query.queryKind !== 'gantt' && (
        <>
          {query.queryKind !== 'analysis' && (
            <label>
              {t('signalDashboard.fields.limit')}
              <InputNumber
                aria-label={t('signalDashboard.fields.limit')}
                value={query.limit ?? null}
                min={1}
                max={query.signal === 'metrics' ? 32 : 1000}
                onChange={value => change({ limit: value ?? undefined })}
              />
            </label>
          )}
          <details>
            <summary>{t('signalDashboard.queryContext')}</summary>
            <div className={styles.fields}>
              {(
                [
                  'serviceName',
                  'serviceNamespace',
                  'environment',
                  'entityId',
                  'entityType',
                  'collectorId',
                  'instance',
                  'endpoint'
                ] as const
              ).map(field => (
                <label key={field}>
                  {t('signalDashboard.fields.' + field)}
                  <Input
                    aria-label={t('signalDashboard.queryContextField', { field: t('signalDashboard.fields.' + field) })}
                    value={query.context?.[field] ?? ''}
                    onChange={event => change({ [field]: event.target.value }, 'context')}
                  />
                </label>
              ))}
            </div>
          </details>
        </>
      )}
    </>
  );
}
