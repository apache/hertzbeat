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

import type { ColumnType } from 'antd/es/table';
import { useId, useLayoutEffect, useState } from 'react';

import { ColumnResizeHandle } from '@/shared/operational-page/column-resize-handle';

import type { MonitorListRow } from '../model/monitor-list-snapshot';

import styles from './monitor-list-table.module.css';

export type MonitorColumn = ColumnType<MonitorListRow> & {
  title: string;
  minWidth: number;
  share: number;
};

export const selectionWidth = 36;

export function useMonitorColumns(definitions: MonitorColumn[], canSelect: boolean) {
  const id = useId();
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [shares, setShares] = useState(() => definitions.map(column => column.share));
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  // Split only the spare space. Each drag trades width with the next column,
  // so a narrower viewport never inherits a wider table from the last drag.
  const minimum = definitions.reduce((sum, column) => sum + column.minWidth, canSelect ? selectionWidth : 0);
  const unit = Math.max(0, width - minimum) / shares.reduce((sum, weight) => sum + weight, 0);
  const columns = definitions.map(({ title, minWidth, share, ...column }, index) => {
    const current = shares[index] ?? share;
    const pixels = minWidth + unit * current;
    const pair = current + (shares[index + 1] ?? 0);
    const labelId = `${id}-label-${index}`;
    const resize = (next: number) => {
      if (!unit) return;
      const weight = Math.max(0, Math.min(pair, (next - minWidth) / unit));
      const updated = [...shares];
      updated[index] = weight;
      updated[index + 1] = pair - weight;
      setShares(updated);
    };
    return {
      ...column,
      width: pixels,
      onHeaderCell: () => ({ 'aria-labelledby': labelId }),
      title: (
        <>
          <span id={labelId}>{title}</span>
          {index < definitions.length - 1 && (
            <ColumnResizeHandle
              field={title}
              className={styles.edge}
              width={Math.round(pixels)}
              min={minWidth}
              max={Math.round(minWidth + unit * pair)}
              resize={resize}
            />
          )}
        </>
      )
    };
  });
  return { setElement, columns };
}
