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

import { Select, Space, Table } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import type { EndpointTimeView } from '@/shared/navigation/endpoint-chart';
import { useTranslation } from 'react-i18next';
import { HertzBeatMetricTimeSeriesResult, HertzBeatTimeZoneProvider } from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import { requestTimeView, type RequestTime, type RequestTimeGroup, type RequestTimeMode } from '../model/request-time';
import { serviceChartMessages } from '../model/service-chart-messages';
import type { ServiceRead } from '../model/services-model';
import styles from './request-time-panel.module.css';
import shared from './observed-service.module.css';

type Period = { window: ExactTimeWindow; timeZone: string };
type TimeChoices = Pick<EndpointTimeView, 'mode' | 'group'>;
type Controls = {
  setMode: (value: RequestTimeMode) => void;
  setGroup: (value: RequestTimeGroup) => void;
  action?: ReactNode;
};

export function RequestTimePanel({
  data,
  open,
  setOpen,
  dashboardLink,
  ...period
}: Period & {
  data: ServiceRead<RequestTime>;
  open: boolean;
  setOpen: (value: boolean) => void;
  dashboardLink?: ((view: EndpointTimeView) => ReactNode) | undefined;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<RequestTimeMode>('average');
  const [group, setGroup] = useState<RequestTimeGroup>('service');
  const controls = { setMode, setGroup, action: dashboardLink?.({ kind: 'request-time', mode, group }) };
  return (
    <details className={shared.evidenceSection} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{t('services.requestTime.title')}</summary>
      {open && <RequestTimeEvidence result={data} {...period} mode={mode} group={group} controls={controls} />}
    </details>
  );
}

export function RequestTimeEvidence({
  result,
  ...display
}: Period & TimeChoices & { result: ServiceRead<RequestTime>; controls?: Controls }) {
  const { t } = useTranslation();
  if (result.kind !== 'ready') {
    return <p role="status">{t('services.state.' + (result.kind === 'idle' ? 'loading' : result.kind))}</p>;
  }
  const { data } = result;
  if (!data.requests) return <p role="status">{t('services.requestTime.empty')}</p>;
  const incomplete = data.sampled - data.measured - data.limitSkipped;
  return (
    <>
      <p className={styles.coverage}>
        {t('services.requestTime.coverage', { measured: data.measured, requests: data.requests })}
        {data.sampled < data.requests && ' ' + t('services.requestTime.sampled', { sampled: data.sampled })}
        {incomplete > 0 && ' ' + t('services.requestTime.incomplete', { skipped: incomplete })}
        {data.limitSkipped > 0 && ' ' + t('services.requestTime.limited', { skipped: data.limitSkipped })}
      </p>
      {data.measured > 0 && <TimeBreakdown data={data} {...display} />}
    </>
  );
}

function TimeBreakdown({
  data,
  window,
  timeZone,
  controls,
  mode,
  group
}: Period & TimeChoices & { data: RequestTime; controls?: Controls }) {
  const { t, i18n } = useTranslation();
  const view = useMemo(
    () =>
      requestTimeView(data, window, mode, group, {
        unnamed: t('services.unnamedOperation'),
        other: t('services.requestTime.other')
      }),
    [data, window, mode, group, t]
  );
  const title = t('services.requestTime.' + mode);
  const unit = mode === 'share' ? '%' : ' ms';
  const format = (v: number | null) =>
    v === null ? '—' : v.toLocaleString(i18n.language, { maximumSignificantDigits: 5 }) + unit;
  return (
    <>
      {controls ? (
        <RequestTimeControls {...controls} mode={mode} group={group} total={format(view.total)} />
      ) : (
        <strong>{format(view.total)}</strong>
      )}
      {view.series.length > 1 && view.total !== null && (
        <RequestTimeChart series={view.series} window={window} timeZone={timeZone} title={title} />
      )}
      <Table
        key={group}
        size="small"
        rowKey="key"
        dataSource={view.rows}
        pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          {
            title: t(group === 'service' ? 'services.service' : 'serviceMap.resource'),
            key: 'name',
            render: (_, row) => (
              <>
                <span>{row.name}</span>
                {row.context && <small className={styles.context}>{row.context}</small>}
              </>
            )
          },
          { title, key: 'value', align: 'right', render: (_, row) => format(row.value) }
        ]}
      />
      <p className={styles.coverage}>{t('services.requestTime.overlap')}</p>
    </>
  );
}

function RequestTimeControls({
  mode,
  group,
  setMode,
  setGroup,
  total,
  action
}: TimeChoices & Controls & { total: string }) {
  const { t } = useTranslation();
  return (
    <Space wrap className={styles.controls ?? ''}>
      <Select<RequestTimeMode>
        aria-label={t('services.requestTime.measure')}
        value={mode}
        onChange={setMode}
        className={styles.measure ?? ''}
        popupMatchSelectWidth={false}
        options={(['average', 'total', 'share'] as const).map(value => ({
          value,
          label: t('services.requestTime.' + value)
        }))}
      />
      <Select<RequestTimeGroup>
        aria-label={t('serviceMap.groupBy')}
        value={group}
        onChange={setGroup}
        className={styles.group ?? ''}
        popupMatchSelectWidth={false}
        options={[
          { value: 'service', label: t('services.service') },
          { value: 'resource', label: t('serviceMap.resource') }
        ]}
      />
      <strong>{total}</strong>
      {action}
    </Space>
  );
}

function RequestTimeChart({
  series,
  window,
  timeZone,
  title
}: Period & {
  series: ReturnType<typeof requestTimeView>['series'];
  title: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.chart}>
      <HertzBeatTimeZoneProvider timeZone={timeZone}>
        <HertzBeatMetricTimeSeriesResult
          title={title}
          ariaLabel={title}
          messages={serviceChartMessages(t)}
          variant="compact"
          timeSeriesDisplay="bar"
          timeSeriesLegend
          query={{
            signal: 'metrics',
            queryKind: 'time-series',
            timeWindow: window,
            metric: { name: 'request_execution_time' }
          }}
          outcome={{
            state: 'ready',
            truncated: false,
            data: { source: 'Greptime', timeWindow: window, series }
          }}
        />
      </HertzBeatTimeZoneProvider>
    </div>
  );
}
