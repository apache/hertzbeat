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

import type { MonitorMetricWorkbenchController } from '../model/monitor-detail-model';
import { monitorGroupLabel, type MonitorMetricLabels } from '../model/monitor-metric-labels';
import styles from './monitor-realtime-card.module.css';
import { RealtimeEvidence } from './monitor-realtime-evidence';
import { RealtimeFavoriteButton } from './monitor-realtime-group-support';
import { formatGroupTime } from './monitor-realtime-group-time';

export function RealtimeGroupCard({
  group,
  state,
  onSelectMetric,
  onToggleGroup,
  retry,
  collapsed = false
}: {
  group: MonitorMetricWorkbenchController['state']['realtimeGroups'][number];
  state: MonitorMetricWorkbenchController['state'];
  onSelectMetric?: ((metricKey: string) => void) | undefined;
  retry: () => void;
  onToggleGroup: MonitorMetricWorkbenchController['actions']['toggleRealtimeFavorite'];
  collapsed?: boolean | undefined;
}) {
  return (
    <article className={styles.realtimeGroup} data-monitor-group={group.group}>
      <RealtimeGroupHeader
        group={group}
        labels={state.metricLabels}
        onToggle={state.readOnly ? undefined : onToggleGroup}
      />
      {collapsed ? null : (
        <RealtimeGroupBody retry={retry} group={group} state={state} onSelectMetric={onSelectMetric} />
      )}
    </article>
  );
}

function RealtimeGroupHeader({
  group,
  labels,
  onToggle
}: {
  group: MonitorMetricWorkbenchController['state']['realtimeGroups'][number];
  labels: MonitorMetricLabels | undefined;
  onToggle: MonitorMetricWorkbenchController['actions']['toggleRealtimeFavorite'] | undefined;
}) {
  const { t } = useTranslation();
  return (
    <header className={styles.realtimeGroupHeader} data-layout-panel-header="">
      <div className={styles.realtimeGroupIdentity}>
        <h5 title={group.group}>{monitorGroupLabel(labels, group.group)}</h5>
        <time>{formatGroupTime(group.result)}</time>
      </div>
      <div className={styles.realtimeGroupActions}>
        <span>{t('monitorMetrics.itemCount', { count: group.result.rows.length })}</span>
        {onToggle && <RealtimeFavoriteButton group={group} onToggle={onToggle} />}
      </div>
    </header>
  );
}

function RealtimeGroupBody({
  group,
  retry,
  state,
  onSelectMetric
}: {
  retry: () => void;
  group: MonitorMetricWorkbenchController['state']['realtimeGroups'][number];
  state: MonitorMetricWorkbenchController['state'];
  onSelectMetric?: ((metricKey: string) => void) | undefined;
}) {
  return (
    <div className={styles.realtimeGroupBody}>
      <RealtimeEvidence
        evidence={group.result}
        retry={retry}
        group={group.group}
        labels={state.metricLabels}
        metricOptions={state.catalog.options}
        selectedMetricKey={state.metricKey}
        onSelectMetric={onSelectMetric}
      />
    </div>
  );
}
