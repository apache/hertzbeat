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

import { FullscreenOutlined } from '@ant-design/icons';
import { Button, Modal } from 'antd';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MonitorHistoryChart } from '../model/monitor-detail-model';
import { monitorHistoryLegends } from '../model/monitor-history-legend';
import { HistoryChartEvidence } from './monitor-history-chart';
import styles from './monitor-history-legend-button.module.css';

type Props = { chart: MonitorHistoryChart; title: string };

export function MonitorHistoryLegendButton({ chart, title }: Props) {
  if (chart.result.kind !== 'ready' || chart.result.rows.length < 2) return null;
  return <ChartDialog key={chart.metric.key} chart={chart} title={title} />;
}

function ChartDialog({ chart, title }: Props) {
  const { t } = useTranslation();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const action = t('monitorMetrics.enlargeHistory', { title });
  const rows = chart.result.rows;
  return (
    <>
      <Button
        ref={trigger}
        type="text"
        size="small"
        aria-haspopup="dialog"
        aria-label={action}
        title={action}
        icon={<FullscreenOutlined />}
        onClick={() => setOpen(true)}
      />
      <Modal
        open={open}
        footer={null}
        destroyOnHidden
        focusTriggerAfterClose={false}
        afterClose={() => trigger.current?.focus({ preventScroll: true })}
        width={960}
        onCancel={() => setOpen(false)}
        title={t('monitorMetrics.historyLegendTitle', { title, count: rows.length })}
      >
        <div className={styles.expandedHistory}>
          <HistoryChartEvidence chart={chart} title={title} />
          <HistoryLegend chart={chart} />
        </div>
      </Modal>
    </>
  );
}

function HistoryLegend({ chart }: Pick<Props, 'chart'>) {
  const rows = chart.result.rows;
  const labels = monitorHistoryLegends(rows);
  const legend = useRef<HTMLDListElement>(null);
  // The portal is hidden on mount. Focus as soon as it has a box, before
  // the entrance animation completes, without interrupting a user tabbing inside.
  useLayoutEffect(() => {
    const node = legend.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!node.getClientRects().length) return;
      observer.disconnect();
      if (!node.closest('[role="dialog"]')?.contains(document.activeElement)) node.focus({ preventScroll: true });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <dl ref={legend} tabIndex={0} className={styles.historyLegend}>
      {rows.map((row, i) => (
        <div key={row.name}>
          <dt>{labels[i]}</dt>
          <dd>{row.name}</dd>
        </div>
      ))}
    </dl>
  );
}
