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
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { useSharedTimeOptional } from '@/shared/time';
import type { buildServiceRuntimeQuery } from '../model/services-navigation';
import styles from './observed-service.module.css';

type RuntimeQuery = ReturnType<typeof buildServiceRuntimeQuery>;
export type ServiceRuntimeSlot = {
  RuntimeMetrics?:
    | ComponentType<{
        query: RuntimeQuery;
        source: ServicesQuery;
        selected: string | undefined;
        select: (name: string) => void;
        revision: number;
      }>
    | undefined;
};

export function ServiceRuntimeSection({
  query,
  source,
  RuntimeMetrics
}: ServiceRuntimeSlot & { query: RuntimeQuery; source: ServicesQuery }) {
  const { t } = useTranslation();
  const [selected, select] = useState(source.runtimeMetric);
  const [open, setOpen] = useState(Boolean(source.runtimeMetric));
  const revision = useSharedTimeOptional()?.refreshRevision ?? 0;
  if (!RuntimeMetrics) return null;
  return (
    <details className={styles.evidenceSection} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{t('services.runtime.title')}</summary>
      {open && (
        <Suspense fallback={<p role="status">{t('services.state.loading')}</p>}>
          <RuntimeMetrics query={query} source={source} selected={selected} select={select} revision={revision} />
        </Suspense>
      )}
    </details>
  );
}
