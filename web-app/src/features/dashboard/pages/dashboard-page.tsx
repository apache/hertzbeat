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

import { ReloadOutlined } from '@ant-design/icons';
import { Button, Tabs } from 'antd';
import { DashboardRecentMonitors } from '../components/dashboard-recent-monitors';
import { useTranslation } from 'react-i18next';
import { OperationalPage } from '@/shared/operational-page';
import { DashboardMonitorStatus, DashboardAttention, DashboardContinue } from '../components/dashboard-overview';
import { DashboardSetupActions } from '../components/dashboard-setup-actions';
import { DashboardMetricPreview } from '../components/dashboard-metric-preview';
import { DashboardLogPreview } from '../components/dashboard-log-preview';
import { DashboardTracePreview } from '../components/dashboard-trace-preview';
import styles from '../components/dashboard-start.module.css';
import { useDashboardStartController } from '../controller/use-dashboard-start-controller';

export function DashboardPage() {
  const { t } = useTranslation();
  const start = useDashboardStartController();
  const signals = start.signals;
  const history = { overview: start.overview, directoryTarget: start.savedQueriesTarget };
  const overview = (
    <div className={styles.overview}>
      <div className={styles.summary}>
        <DashboardMonitorStatus overview={start.overview} />
        <DashboardAttention overview={start.overview} rotation={start.attentionRotation} />
      </div>
      <section aria-label={t('dashboard.v3.signalOverview')} className={styles.signalSection}>
        <span className={styles.signalWindow}>{t('dashboard.v2.last15m')}</span>
        <div className={styles.signalGrid}>
          <DashboardMetricPreview signals={signals} />
          <DashboardLogPreview signals={signals} />
          <DashboardTracePreview signals={signals} />
        </div>
      </section>

      <DashboardContinue {...history} preview />
      <DashboardRecentMonitors monitors={start.overview.recentMonitors} />
    </div>
  );
  return (
    <div className={styles.page} data-dashboard-start>
      <OperationalPage mode="workspace">
        <Tabs
          role="region"
          aria-label={t('dashboard.v4.operations')}
          renderTabBar={(props, DefaultTabBar) => (
            <div className={styles.bar}>
              <DefaultTabBar {...props} />
              <Button
                icon={<ReloadOutlined />}
                aria-label={t('common.refresh')}
                title={t('common.refresh')}
                loading={start.overview.refreshing}
                onClick={() => {
                  void start.overview.refresh();
                  signals.refresh();
                }}
              />
              <div className={styles.pageActions}>
                <DashboardSetupActions
                  canCreateMonitor={start.canCreateMonitor}
                  createMonitorTarget={start.createMonitorTarget}
                  telemetryTarget={start.telemetryTarget}
                />
              </div>
            </div>
          )}
          items={[
            { key: 'overview', label: t('dashboard.workspace.overview'), children: overview },
            { key: 'recent', label: t('dashboard.v4.recent'), children: <DashboardContinue {...history} /> }
          ]}
        />
      </OperationalPage>
    </div>
  );
}
