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

import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { MIN_LOG_COLUMN_WIDTH } from '../model/log-column';

type Column = { id: string; width?: string | number | undefined };
type Widths = Partial<Record<string, number>>;

export function useSignalColumnSizes(
  table: RefObject<HTMLTableElement>,
  columns: Column[],
  edited: Widths,
  style: CSSProperties | undefined,
  active: boolean
) {
  const [drag, setDrag] = useState<{ id: string; width: number }>();
  const [viewport, setViewport] = useState(0);
  const [basis, setBasis] = useState<{ schema: string; widths: Widths }>();
  const custom = active && columns.some(({ id }) => drag?.id === id || Object.hasOwn(edited, id));
  const schema = custom
    ? JSON.stringify([viewport, style?.width, style?.minWidth, columns.map(c => [c.id, c.width])])
    : '';

  useLayoutEffect(() => {
    const parent = table.current?.parentElement;
    if (!custom || !parent) return;
    const update = () => setViewport(parent.clientWidth);
    update();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [custom, table]);

  // Measure the actual responsive defaults before paint. Only committed edits go into preferences.
  const measure = useCallback(
    (row: HTMLTableRowElement | null) => {
      if (!row) return;
      const widths = Object.fromEntries(
        Array.from(row.cells, cell => [
          cell.dataset.columnId!,
          cell.getBoundingClientRect().width || MIN_LOG_COLUMN_WIDTH
        ])
      );
      setBasis({ schema, widths });
    },
    [schema]
  );

  const sizes: Widths =
    custom && basis?.schema === schema ? { ...basis.widths, ...edited, ...(drag && { [drag.id]: drag.width }) } : {};
  return {
    sizes,
    measure: custom && basis?.schema !== schema ? measure : undefined,
    preview: (id: string, width: number | undefined) => {
      setDrag(width === undefined ? undefined : { id, width });
    }
  };
}
