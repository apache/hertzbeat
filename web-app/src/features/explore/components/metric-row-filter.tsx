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

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Popover } from 'antd';
import { TagsOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { MetricQueryRow } from '@/platform/perses';
import { MetricFilterExpression } from './metric-filter-expression';
import styles from './explore-metric-plan-editor.module.css';

type Props = {
  row: MetricQueryRow;
  update: (patch: Partial<MetricQueryRow>) => void;
  activeRef: string;
  lockedLabels?: readonly string[] | undefined;
  discoveryControls?: ReactNode;
};

export function MetricRowFilter({ row, update, activeRef, lockedLabels, discoveryControls }: Props) {
  const { t } = useTranslation();
  const { trigger, content, open, setOpen, close } = useMetricFilterPopup(activeRef, row.refId);
  return (
    <div className={styles.from}>
      <span>{t('explore.metricComposition.fromLabel')}</span>
      <MetricFilterExpression
        raw={row.metricFilter ?? ''}
        label={`${row.refId} ${t('exploreMetric.filter')}`}
        locked={lockedLabels}
        change={metricFilter => update({ metricFilter })}
      />
      <Popover
        fresh
        trigger="click"
        placement="bottomLeft"
        open={open}
        onOpenChange={setOpen}
        content={
          <div
            className={styles.labelPopover}
            ref={content}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.defaultPrevented) {
                event.stopPropagation();
                close();
              }
            }}
          >
            {discoveryControls}
          </div>
        }
      >
        <Button
          ref={trigger}
          type="text"
          icon={<TagsOutlined />}
          aria-label={t('explore.metricComposition.discoverFor', { ref: row.refId })}
          aria-expanded={open}
          title={t('explore.metricComposition.discoverFor', { ref: row.refId })}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
        />
      </Popover>
    </div>
  );
}

function useMetricFilterPopup(activeRef: string, rowRef: string) {
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [popup, setPopup] = useState({ owner: activeRef, open: false });
  if (popup.owner !== activeRef) setPopup({ owner: activeRef, open: false });
  const open = popup.open && popup.owner === activeRef && activeRef === rowRef;
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      // The operator may have already tabbed into help or moved on to another field.
      if (document.activeElement !== trigger.current && document.activeElement !== document.body) return;
      content.current?.querySelector<HTMLInputElement>('input:not([disabled])')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return {
    trigger,
    content,
    open,
    setOpen: (next: boolean) => setPopup({ owner: activeRef, open: next }),
    close: () => {
      setPopup({ owner: activeRef, open: false });
      trigger.current?.focus();
    }
  };
}
