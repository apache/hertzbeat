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
import { Link } from 'react-router-dom';
import { Tag } from 'antd';
import { monitorStatusColor, monitorStatusKey } from '@/features/monitor';
import { buildMonitorDetailPath, monitorRoutePaths } from '@/shared/navigation/app-paths';
import type { DashboardOverview } from '../model/dashboard-overview';
import { EventTime } from './dashboard-attention-rows';
import styles from './dashboard-overview.module.css';

export function DashboardRecentMonitors({ monitors }: { monitors: DashboardOverview['recentMonitors'] }) {
  const { t } = useTranslation();
  return (
    <section className={styles.historySection} aria-labelledby="start-monitors-title">
      <div className={styles.historyHeading}>
        <h3 id="start-monitors-title">{t('dashboard.v4.recentMonitors')}</h3>
        <Link to={monitorRoutePaths.list}>{t('dashboard.openMonitors')}</Link>
      </div>
      {typeof monitors === 'string' || !monitors.length ? (
        <p className={styles.empty} role="status">
          {typeof monitors === 'string'
            ? t(`dashboard.workspace.states.${monitors}`)
            : t('dashboard.daily.monitors.empty')}
        </p>
      ) : (
        <ul className={styles.monitorList}>
          {monitors.map(monitor => (
            <li key={monitor.id}>
              <Link to={buildMonitorDetailPath(monitor.id)} title={monitor.name}>
                {monitor.name}
              </Link>
              <span title={monitor.app}>{monitor.app}</span>
              <Tag color={monitorStatusColor(monitor.status)}>{t(monitorStatusKey(monitor.status))}</Tag>
              <EventTime value={monitor.gmtUpdate} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
