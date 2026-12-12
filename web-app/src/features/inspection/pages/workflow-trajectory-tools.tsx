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
import { Button, Input } from 'antd';
import { ApiOutlined, ClockCircleOutlined, OrderedListOutlined, SearchOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { executionDuration, executionRevision } from '../model/workflow-presentation';

export function TrajectoryHeader({
  name,
  version,
  close,
  backAction,
  openBrowser,
  openReport
}: {
  name: string;
  version: string | undefined;
  close: () => void;
  backAction: ReactNode;
  openBrowser?: (() => void) | undefined;
  openReport: () => void;
}) {
  const { t } = useTranslation();
  return (
    <header className="inspection-trace__header">
      <nav aria-label={t('inspection.trace.views')} data-hb-line-tabs="">
        <button type="button" onClick={close}>
          {t('inspection.trace.canvas')}
        </button>
        <button type="button" aria-current="page">
          {t('inspection.execution.trajectory')}
        </button>
      </nav>
      <strong title={name}>{name}</strong>
      <span>{executionRevision(t, version)}</span>
      {backAction}
      {openBrowser && (
        <Button size="small" type="text" onClick={openBrowser}>
          {t('inspection.browser.title')}
        </Button>
      )}
      <Button size="small" type="text" onClick={openReport}>
        {t('inspection.execution.report')}
      </Button>
    </header>
  );
}
export function TrajectoryTools({
  duration,
  requests,
  collapsed,
  toggle,
  search,
  setSearch
}: {
  duration: number | undefined;
  requests: number | undefined;
  collapsed: boolean;
  toggle: () => void;
  search: string;
  setSearch: (value: string) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="inspection-trace__tools">
      <span>
        <ClockCircleOutlined /> {executionDuration(i18n.language, duration)}
      </span>
      <button type="button" aria-pressed={collapsed} onClick={toggle}>
        <OrderedListOutlined /> {t(collapsed ? 'inspection.trace.expand' : 'inspection.trace.collapse')}
      </button>
      <span>
        <ApiOutlined /> {t('inspection.trace.requests')} {requests ?? '—'}
      </span>
      <Input
        size="small"
        prefix={<SearchOutlined />}
        allowClear
        aria-label={t('inspection.execution.search')}
        placeholder={t('inspection.execution.search')}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />
    </div>
  );
}
