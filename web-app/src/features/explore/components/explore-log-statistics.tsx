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

import type { TFunction } from 'i18next';
import { useState, type ReactNode } from 'react';
import { DownOutlined, UpOutlined } from '@ant-design/icons';

import { HertzBeatMetricTimeSeriesResult } from '@/platform/perses';
import { formatShortLocalTime } from '@/shared/time';
import type { ExactTimeWindow } from '@/shared/query-context';

import { createLogTrendPersesResult } from '../model/explore-perses-result-model';
import type { LogHistoryEvidence } from '../model/explore-signal-contract';
import { explorePersesMessages } from './explore-perses-messages';
import styles from './log-result.module.css';
import { ExploreLogSeverityLegend } from './explore-log-severity-legend';

type StatisticsProps = {
  statistics: Pick<LogHistoryEvidence, 'overview' | 'trend'>;
  timeWindow: ExactTimeWindow;
  timeZone?: string | undefined;
  runtimeIdentity: string;
  defaultCollapsed?: boolean;
  headerAction?: ReactNode;
  onTimeWindowChange?: ((window: ExactTimeWindow) => void) | undefined;
  retry?: (() => Promise<void>) | undefined;
  t: TFunction;
};

export function ExploreLogStatistics(props: StatisticsProps) {
  return (
    <div className={styles.statistics}>
      <Trend key={props.defaultCollapsed ? 'timeseries' : 'logs'} {...props} />
    </div>
  );
}

function Trend({
  defaultCollapsed = false,
  headerAction,
  statistics,
  timeWindow,
  timeZone,
  runtimeIdentity,
  onTimeWindowChange,
  retry,
  t
}: StatisticsProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const rows = statistics.trend.kind === 'ready' ? statistics.trend.data.buckets : [];
  const single = rows.length === 1 ? rows[0] : undefined;
  const density = collapsed ? 'compact' : 'visualization';
  const evidenceState = trendEvidenceState(statistics.trend, rows.length, single, timeZone, t);
  return (
    <section className={styles.trend} aria-label={t('exploreLog.trend')} data-trend-density={density}>
      <header className={styles.trendHeader}>
        <div className={styles.trendHeading}>{evidenceState}</div>
        <div className={styles.trendLegend}>
          <ExploreLogSeverityLegend statistics={statistics} t={t} />
        </div>
        {headerAction && <div className={styles.trendHeaderAction}>{headerAction}</div>}
        {retry && (
          <button type="button" className={styles.trendRetry} onClick={() => void retry()}>
            {t('common.retry')}
          </button>
        )}
        <TrendCollapseToggle available={rows.length > 0} collapsed={collapsed} onChange={setCollapsed} t={t} />
      </header>
      {!collapsed && statistics.trend.kind === 'ready' && rows.length > 0 ? (
        <TrendResult
          trend={statistics.trend.data}
          timeWindow={timeWindow}
          timeZone={timeZone}
          runtimeIdentity={runtimeIdentity}
          onTimeWindowChange={onTimeWindowChange}
          t={t}
        />
      ) : null}
    </section>
  );
}

function TrendCollapseToggle({
  available,
  collapsed,
  onChange,
  t
}: {
  available: boolean;
  collapsed: boolean;
  onChange: (collapsed: boolean) => void;
  t: TFunction;
}) {
  if (!available) return null;
  return (
    <button
      type="button"
      className={styles.trendToggle}
      aria-label={t(collapsed ? 'explore.perses.expandTrend' : 'explore.perses.collapseTrend')}
      aria-expanded={!collapsed}
      onClick={() => onChange(!collapsed)}
    >
      {collapsed ? <DownOutlined aria-hidden /> : <UpOutlined aria-hidden />}
    </button>
  );
}

function trendEvidenceState(
  trend: LogHistoryEvidence['trend'],
  rowCount: number,
  single: { start: number; count: number } | undefined,
  timeZone: string | undefined,
  t: TFunction
): ReactNode {
  if (trend.kind === 'error') {
    return (
      <span className={styles.evidenceState} role="alert">
        {t(trend.reason === 'permission' ? 'exploreLog.trendPermission' : 'exploreLog.statisticsUnavailable')}
      </span>
    );
  }
  if (rowCount === 0) return <span className={styles.evidenceState}>{t('exploreLog.trendEmpty')}</span>;
  if (single) {
    const time = formatShortLocalTime(single.start, { timeZone });
    const message = t('exploreLog.trendInsufficient', { count: single.count });
    return (
      <span className={styles.evidenceState} title={time + ' · ' + message}>
        <time dateTime={new Date(single.start).toISOString()}>{time}</time> · <span>{message}</span>
      </span>
    );
  }
  return null;
}

function TrendResult({
  trend,
  timeZone,
  timeWindow,
  runtimeIdentity,
  onTimeWindowChange,
  t
}: {
  trend: Extract<LogHistoryEvidence['trend'], { kind: 'ready' }>['data'];
  timeZone?: string | undefined;
  timeWindow: ExactTimeWindow;
  runtimeIdentity: string;
  onTimeWindowChange?: ((window: ExactTimeWindow) => void) | undefined;
  t: TFunction;
}) {
  const result = createLogTrendPersesResult(trend, timeWindow, runtimeIdentity);
  const peak = Math.max(...trend.buckets.map(bucket => bucket.count));
  return (
    <HertzBeatMetricTimeSeriesResult
      className={styles.trendChart}
      title={t('exploreLog.trend')}
      ariaLabel={t('exploreLog.trend')}
      query={result.query}
      outcome={result.outcome}
      runtimeIdentity={result.runtimeIdentity}
      messages={explorePersesMessages(t)}
      timeSeriesDisplay="bar"
      timeSeriesCompact
      logVolume={{ intervalMs: trend.intervalMs, timeZone }}
      timeSeriesCountAxisMax={peak}
      timeSeriesYDomain={peak > 0 ? { min: 0, max: peak } : undefined}
      onTimeWindowChange={onTimeWindowChange}
      timeWindowChangeEnabled={onTimeWindowChange != null}
      variant="compact"
    />
  );
}
