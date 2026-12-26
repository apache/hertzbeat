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

import { App, Button } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import { MenuFoldOutlined, MenuUnfoldOutlined, PlusOutlined } from '@ant-design/icons';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { useExplorePageController } from '../controller/use-explore-page-controller';
import { useMetricSessionOwner, useMetricSessions } from '../controller/use-metric-sessions';
import type { MetricExploreQuery } from '../model/explore-query';
import type { SavedQueriesViewModel } from '../model/explore-saved-query-view-model';
import { buildExplorePath } from '../model/explore-model';
import { metricSessionFromLocation, type MetricSessionEntry } from '../model/metric-session-entry';
import { MetricSessionList } from '../components/metric-session-list';
import styles from '../components/metric-session-workspace.module.css';

type Props = {
  query: MetricExploreQuery;
  controller: ReturnType<typeof useExplorePageController>;
  views: SavedQueriesViewModel;
};

export function MetricSessionWorkspace({ children, ...props }: Props & { children: ReactNode }) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  const toggleLabel = t(collapsed ? 'explore.desk.showSessions' : 'explore.desk.hideSessions');
  const owner = useMetricSessionOwner();
  return (
    <div className={styles.workspace} data-metric-sessions>
      <aside className={styles.rail} aria-label={t('explore.desk.sessions')} data-collapsed={collapsed}>
        <header>
          <h3 hidden={collapsed}>{t('explore.desk.sessions')}</h3>
          <Button
            type="text"
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            aria-label={toggleLabel}
            title={toggleLabel}
            aria-expanded={!collapsed}
            aria-controls={contentId}
            onClick={() => setCollapsed(value => !value)}
          />
        </header>
        <div id={contentId} className={styles.railContent} hidden={collapsed}>
          <SessionRail key={owner} {...props} owner={owner} />
        </div>
      </aside>
      <div className={styles.main}>{children}</div>
    </div>
  );
}

function completedMetricResult(result: Props['controller']['result']) {
  if (result.kind !== 'metric' || !['ready', 'empty'].includes(result.state.kind)) return false;
  const batch = result.data?.composition;
  // A composition can render even when a source was denied or a formula failed.
  if (!batch) return true;
  return (
    batch.sources.length > 0 &&
    batch.sources.every(source => !source.failure && ['ready', 'empty'].includes(source.state)) &&
    batch.formulas.every(formula => formula.state !== 'unavailable')
  );
}

function SessionRail({ controller, query, views, owner }: Props & { owner: string }) {
  const { t } = useTranslation();
  const result = controller.result;
  const success = completedMetricResult(result);
  const label = views.active?.viewKey === query.savedView && !views.activeChanged ? views.active?.label : undefined;
  const openPath = useNavigate();
  const selection = metricSessionFromLocation(useLocation().state);
  const { entries, togglePin, rename, current, duplicate, remove } = useMetricSessions(owner, query, success, label, {
    activeId: selection?.owner === owner ? selection.id : undefined,
    window: result.kind === 'metric' ? result.window : undefined
  });
  const { modal, message } = App.useApp();
  const { timeRange, start, end, timeZone, windowMode, source } = query;
  const emptyPath = buildExplorePath({ signal: 'metrics', timeRange, start, end, timeZone, windowMode, source });
  const dirty = views.dirty || Boolean(views.activeChanged);
  function navigate(path: string, id: string) {
    controller.submission.resetDraft();
    void openPath(path, { state: { replaceExploreQuery: true, metricSession: { owner, id } } });
  }
  function switchSession(action: () => void) {
    if (dirty) modal.confirm({ title: t('explore.desk.discardSessionDraft'), onOk: action });
    else action();
  }
  function openCopy(row: MetricSessionEntry) {
    switchSession(() => {
      const copy = duplicate(row.id, t('explore.desk.copyName', { name: row.label }));
      if (copy === 'full') void message.info(t('explore.desk.copyUnavailable'));
      else if (copy) navigate(copy.path, copy.id);
    });
  }
  const startSession = () => navigate(emptyPath, crypto.randomUUID());
  function removeSession(row: MetricSessionEntry) {
    if (row.id !== current) {
      remove(row.id);
      return;
    }
    switchSession(() => {
      remove(row.id);
      startSession();
    });
  }
  return (
    <>
      <Button icon={<PlusOutlined aria-hidden />} onClick={() => switchSession(startSession)}>
        {t('explore.desk.newQuery')}
      </Button>
      <MetricSessionList
        {...{ entries, current, togglePin, rename }}
        open={row => switchSession(() => navigate(row.path, row.id))}
        duplicate={openCopy}
        remove={removeSession}
      />
    </>
  );
}
