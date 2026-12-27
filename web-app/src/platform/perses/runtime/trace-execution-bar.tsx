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

import { Tooltip } from 'antd';
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TraceSpanRow } from '../datasource/hertzbeat-trace-analytics-schema';
import { traceServiceColor, type TracePaletteMode } from './trace-service-color';
import { spanDuration } from './span-duration';
import styles from './trace-analytics-table.module.css';
import timing from './trace-execution-bar.module.css';

const percentage = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

function TimingTooltip({ title, children }: { title: ReactNode; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('keydown', dismiss, true);
    return () => document.removeEventListener('keydown', dismiss, true);
  }, [open]);
  return (
    <Tooltip title={title} trigger={['hover', 'focus']} open={open} onOpenChange={setOpen} destroyOnHidden>
      {children}
    </Tooltip>
  );
}

export function TraceExecutionBar({ row, mode }: { row: TraceSpanRow; mode?: TracePaletteMode | undefined }) {
  const { t } = useTranslation();
  const execution = row.display?.execution;
  if (execution?.state !== 'complete') {
    const reason = t(`exploreTrace.resultTools.timing.${execution?.state ?? 'unavailable'}`);
    return (
      <TimingTooltip title={reason}>
        <span tabIndex={0} aria-label={reason}>
          —
        </span>
      </TimingTooltip>
    );
  }
  const total = execution.services.reduce((sum, item) => sum + Number(item.nanos), 0);
  if (!total) return <span>{spanDuration('0')}</span>;
  const shares = execution.services.map(item => {
    const fraction = Number(item.nanos) / total;
    return {
      service: item.service,
      duration: spanDuration(item.nanos),
      percent: percentage.format(fraction),
      fraction,
      color: traceServiceColor(item.service, mode)
    };
  });
  const totalLabel = t('exploreTrace.resultTools.execution') + ' · ' + spanDuration(String(total));
  const descriptions = shares.map(item => `${item.service} · ${item.duration} (${item.percent})`);
  return (
    <TimingTooltip title={<TimingLegend total={totalLabel} shares={shares} />}>
      <span
        tabIndex={0}
        role="img"
        aria-label={[totalLabel, ...descriptions].join(', ')}
        className={styles.executionBar}
      >
        {shares.map(item => (
          <span key={item.service} style={{ flexGrow: item.fraction, backgroundColor: item.color }} />
        ))}
      </span>
    </TimingTooltip>
  );
}

function TimingLegend({
  total,
  shares
}: {
  total: string;
  shares: { service: string; color: string; duration: string; percent: string }[];
}) {
  return (
    <>
      <strong>{total}</strong>
      <dl className={timing.shares}>
        {shares.map(item => (
          <div key={item.service}>
            <dt>
              <i aria-hidden="true" style={{ backgroundColor: item.color }} />
              {item.service}
            </dt>
            <dd>{item.duration}</dd>
            <dd>{item.percent}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
