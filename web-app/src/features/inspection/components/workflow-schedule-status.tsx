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
import { useTranslation } from 'react-i18next';
type Schedule = {
  configuration: { enabled: boolean; workflowRef: string; nextFireAt: number | null };
  dispatchEnabled: boolean;
  occurrences: Array<{ id: string; scheduledAt: number; status: string; errorCode: string | null }>;
};
export function WorkflowScheduleStatus({ schedule }: { schedule: Schedule }) {
  const { t } = useTranslation();
  return (
    <div>
      <p>
        {t('inspection.schedule.status', {
          enabled: schedule.configuration.enabled ? t('inspection.schedule.on') : t('inspection.schedule.off'),
          reference: schedule.configuration.workflowRef || '—',
          next: schedule.configuration.nextFireAt ? new Date(schedule.configuration.nextFireAt).toLocaleString() : '—'
        })}
      </p>
      {!schedule.dispatchEnabled && <p>{t('inspection.schedule.processOff')}</p>}
      {schedule.occurrences.slice(0, 5).map(receipt => (
        <p key={receipt.id}>
          {new Date(receipt.scheduledAt).toLocaleString()} · {receipt.status} {receipt.errorCode ?? ''}
        </p>
      ))}
    </div>
  );
}
