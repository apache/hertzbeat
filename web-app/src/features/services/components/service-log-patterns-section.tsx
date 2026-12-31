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

import { Suspense, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useSharedTimeOptional } from '@/shared/time';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { buildServiceLogPatternQuery } from '../model/services-navigation';
import type { ServiceObservationRow } from '../model/service-observation';
import styles from './observed-service.module.css';

export type ServicePatternSlot = {
  LogPatternSummary?:
    | ComponentType<{
        query: ReturnType<typeof buildServiceLogPatternQuery>;
        window: ExactTimeWindow;
        revision: number;
      }>
    | undefined;
};

export function ServiceLogPatternsSection({
  row,
  query,
  window,
  LogPatternSummary
}: ServicePatternSlot & { row: ServiceObservationRow; query: ServicesQuery; window: ExactTimeWindow }) {
  const { t } = useTranslation();
  const revision = useSharedTimeOptional()?.refreshRevision ?? 0;
  const [open, setOpen] = useState(false);
  if (!LogPatternSummary || !row.identity || !row.signals?.includes('logs')) return null;
  return (
    <details className={styles.evidenceSection} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{t('explore.logPatterns.title')}</summary>
      {open && (
        <Suspense fallback={<p role="status">{t('explore.logPatterns.loading')}</p>}>
          <LogPatternSummary
            query={buildServiceLogPatternQuery(query, row.identity)}
            window={window}
            revision={revision}
          />
        </Suspense>
      )}
    </details>
  );
}
