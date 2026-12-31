/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { metricUnitLabel } from '../model/metric-sample-model';
import type { TFunction } from 'i18next';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { MetricCatalogSelection, MetricInventoryViewModel } from '../model/explore-metric-inventory';
import styles from './explore-metric-catalog.module.css';

type Item = NonNullable<MetricInventoryViewModel['data']>['items'][number];
type Props = {
  items: Item[] | undefined;
  draftMetric: string;
  committedMetric: string | undefined;
  select: MetricCatalogSelection;
  t: TFunction;
};

export function MetricCatalogList(props: Props) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const revealSelection = () => reveal(node, node.querySelector('button[aria-pressed="true"]'));
    revealSelection();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealSelection);
    observer.observe(node);
    return () => observer.disconnect();
  }, [props.draftMetric, props.items]);
  return (
    <div
      ref={list}
      className={styles.list}
      role="list"
      aria-label={props.t('exploreMetric.catalog')}
      onKeyDown={moveBetweenMetrics}
    >
      {props.items?.map(item => (
        <MetricChoice key={item.metricName} item={item} {...props} />
      ))}
    </div>
  );
}

function MetricChoice({ item, draftMetric, committedMetric, select, t }: Props & { item: Item }) {
  const descriptionId = useId();
  const declaration =
    item.metadata?.state === 'available'
      ? t('explore.metricComposition.declaredMetadata', {
          type: item.metadata.declaredType ?? '—',
          unit: metricUnitLabel(t, item.metadata.declaredUnit) ?? '—'
        })
      : undefined;
  const label = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      title={item.metricName}
      placement="right"
      trigger={['hover', 'focus']}
      open={open}
      onOpenChange={next => {
        const el = label.current;
        setOpen(Boolean(next && el && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)));
      }}
    >
      <div role="listitem">
        <button
          type="button"
          className={styles.metric}
          aria-label={item.metricName}
          aria-describedby={declaration ? descriptionId : undefined}
          aria-pressed={draftMetric === item.metricName}
          data-committed={committedMetric === item.metricName}
          onClick={() => (item.metadata ? select(item.metricName, item.metadata) : select(item.metricName))}
        >
          <span ref={label}>{item.metricName}</span>
          {declaration && <small title={declaration}>{item.metadata?.declaredType}</small>}
        </button>
        {declaration && (
          <span hidden id={descriptionId}>
            {declaration}
          </span>
        )}
      </div>
    </Tooltip>
  );
}

function moveBetweenMetrics(event: KeyboardEvent<HTMLDivElement>) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !(event.target instanceof HTMLButtonElement))
    return;
  const rows = Array.from(event.currentTarget.querySelectorAll('button'));
  const index = rows.indexOf(event.target);
  const target = {
    Home: 0,
    End: rows.length - 1,
    ArrowDown: Math.min(rows.length - 1, index + 1),
    ArrowUp: Math.max(0, index - 1)
  }[event.key];
  if (target === undefined || index < 0) return;
  event.preventDefault();
  const next = rows[target];
  next?.focus({ preventScroll: true });
  reveal(event.currentTarget, next);
}

// Scrolling ancestors would also move the query fields and the results pane.
function reveal(list: HTMLDivElement, item: Element | null | undefined) {
  if (!list.clientHeight || !item) return;
  const row = item.getBoundingClientRect();
  const viewport = list.getBoundingClientRect();
  if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
  else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
}
