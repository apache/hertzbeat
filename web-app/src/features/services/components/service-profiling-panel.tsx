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

import { Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { ServiceProfileType, ServiceProfilingView } from '../model/service-profiling';
import { ServiceProfileChart } from './service-profile-chart';
import { ServiceRetainedProfileChart } from './service-retained-profile-chart';
import styles from './service-profiling.module.css';
import serviceStyles from './observed-service.module.css';

const sampleLabels = new Map([
  ['cpu', 'cpu'],
  ['samples', 'samples'],
  ['alloc_objects', 'allocatedObjects'],
  ['alloc_space', 'allocatedMemory'],
  ['inuse_objects', 'retainedObjects'],
  ['inuse_space', 'retainedMemory'],
  ['delay', 'contentionTime'],
  ['contentions', 'contentionCount']
]);

type EvidenceProps = { data: ServiceProfilingView; timeWindow: ExactTimeWindow; timeZone: string };

export function ServiceProfilingPanel({ viewKey, ...evidence }: EvidenceProps & { viewKey: string }) {
  const { t } = useTranslation();
  const { data } = evidence;
  if (data.inventory.kind === 'idle' || data.inventory.kind === 'loading') return null;
  if (data.inventory.kind === 'ready' && !data.inventory.data.configured) return null;
  return (
    <details
      className={serviceStyles.evidenceSection}
      open={data.open}
      onToggle={event => data.setOpen(event.currentTarget.open)}
    >
      <summary>{t('services.profiling.title')}</summary>
      {data.open && <ProfileEvidence key={viewKey} {...evidence} />}
    </details>
  );
}

function ProfileEvidence({ data, timeWindow, timeZone }: EvidenceProps) {
  const { t } = useTranslation();
  if (data.inventory.kind !== 'ready') {
    return <p role="status">{t('services.profiling.unavailable')}</p>;
  }
  if (!data.selected) return <p role="status">{t('services.profiling.empty')}</p>;
  return (
    <>
      <div className={styles.toolbar}>
        <Select<string>
          aria-label={t('services.profiling.type')}
          value={data.selected.id}
          popupMatchSelectWidth={false}
          classNames={{ popup: { root: styles.profileOptions ?? '' } }}
          showSearch
          optionFilterProp="label"
          onChange={data.setChoice}
          options={data.types.map(type => {
            const label = sampleLabels.get(type.sample);
            return { value: type.id, label: label ? t('services.profiling.' + label) : type.sample };
          })}
        />
        <span>Pyroscope</span>
      </div>
      {data.selected.sample.startsWith('inuse_') && (
        <ServiceRetainedProfileChart
          data={data.retainedSeries}
          type={data.selected}
          timeWindow={timeWindow}
          timeZone={timeZone}
        />
      )}
      <ProfileStack data={data.graph} type={data.selected} />
    </>
  );
}

function ProfileStack({ data, type }: { data: ServiceProfilingView['graph']; type: ServiceProfileType }) {
  const { t } = useTranslation();
  if (data.kind === 'idle' || data.kind === 'loading') return <p role="status">{t('services.state.loading')}</p>;
  if (data.kind !== 'ready') return <p role="status">{t('services.profiling.unavailable')}</p>;
  if (data.data.total === 0) return <p role="status">{t('services.profiling.empty')}</p>;
  return (
    <>
      {type.sample.startsWith('inuse_') && <p>{t('services.profiling.retainedScope')}</p>}
      <ServiceProfileChart key={type.id} graph={data.data} unit={type.unit} />
    </>
  );
}
