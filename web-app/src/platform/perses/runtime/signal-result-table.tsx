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

import {
  Children,
  Fragment,
  createContext,
  useContext,
  useMemo,
  useRef,
  type HTMLAttributes,
  type TableHTMLAttributes
} from 'react';
import { useTranslation } from 'react-i18next';
import { MIN_LOG_COLUMN_WIDTH } from '../model/log-column';
import { ColumnDragHandle } from './hertzbeat-log-column-drag';
import { ColumnResizeHandle } from './hertzbeat-log-column-controls';
import { useSignalColumnSizes } from './use-signal-column-sizes';
import { useSignalTableLayout } from './use-signal-table-layout';
import styles from './signal-result-table.module.css';

type Column<K extends string> = {
  id: K;
  label: string;
  displayLabel?: string | undefined;
  title?: string | undefined;
  width?: string | number | undefined;
  minWidth?: number | undefined;
  numeric?: boolean;
  sort?: 'ascending' | 'descending' | undefined;
};
type Props<K extends string> = TableHTMLAttributes<HTMLTableElement> & {
  columns: Column<K>[];
  onReorder?: ((order: K[]) => void) | undefined;
  editable?: boolean;
  tableView?: { id: string; label?: string } | undefined;
  widthControls?: { widths: Partial<Record<K, number>>; onResize: (id: K, width: number) => void } | undefined;
};

const RowOrder = createContext<readonly { id: string; index: number }[]>([]);

function ResultRow({ children, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  const order = useContext(RowOrder);
  const cells = Children.toArray(children);
  return (
    <tr {...props}>
      {order.map(({ id, index }) => (
        <Fragment key={id}>{cells[index]}</Fragment>
      ))}
    </tr>
  );
}

function useColumnOrder<K extends string>(columns: Column<K>[], localOrder: string[], reorder: (order: K[]) => void) {
  const arranged = useMemo(() => {
    const available = columns.map((column, index) => ({ ...column, index }));
    if (!localOrder.length) return available;
    return [
      ...localOrder.flatMap(id => available.filter(column => column.id === id)),
      ...available.filter(column => !localOrder.includes(column.id))
    ];
  }, [columns, localOrder]);
  const order = arranged.map(column => column.id);
  const move = (source: string, target: string | undefined, after: boolean) => {
    const item = arranged.find(column => column.id === source);
    if (!item || !target || source === target) return;
    const next = order.filter(id => id !== source);
    const to = next.findIndex(id => id === target);
    if (to < 0) return;
    next.splice(to + Number(after), 0, item.id);
    reorder(next);
  };
  return { arranged, order, move };
}

function ResultHeader<K extends string>({
  column,
  active,
  layout,
  move,
  onMove
}: {
  column: Column<K>;
  active: boolean;
  layout: { preview: (id: string, width: number | undefined) => void; commit: (id: K, width: number) => void };
  move: (source: string, target: string, after: boolean) => void;
  onMove: (id: string, direction: 'left' | 'right') => void;
}) {
  const { t } = useTranslation();
  return (
    <th
      scope="col"
      aria-label={column.label}
      aria-sort={column.sort}
      title={column.title ?? column.label}
      data-column-id={column.id}
      data-log-stat={column.numeric || undefined}
    >
      {active ? (
        <div className={styles.head}>
          <ColumnDragHandle
            id={column.id}
            label={column.label}
            hint={t('explore.logColumns.reorderHint')}
            onDrop={move}
            onMove={onMove}
          />
          <span className={styles.label}>{column.displayLabel ?? column.label}</span>
          <ColumnResizeHandle
            label={t('explore.logColumns.resize', { field: column.label })}
            onPreview={width => layout.preview(column.id, width)}
            onCommit={width => layout.commit(column.id, width)}
          />
        </div>
      ) : (
        (column.displayLabel ?? column.label)
      )}
    </th>
  );
}

function tableStyle(
  columns: Column<string>[],
  order: string[],
  sizes: Partial<Record<string, number>>,
  active: boolean,
  style: Props<string>['style']
) {
  const total =
    active && order.every(id => Object.hasOwn(sizes, id)) ? order.reduce((sum, id) => sum + sizes[id]!, 0) : undefined;
  const minimum = columns.reduce(
    (sum, column) =>
      sum + (column.minWidth ?? (typeof column.width === 'number' ? column.width : MIN_LOG_COLUMN_WIDTH)),
    0
  );
  return {
    ...(active && { width: `max(100%, ${minimum}px)` }),
    ...style,
    ...(total !== undefined && { width: total, minWidth: total })
  };
}

export function SignalResultTable<K extends string>({
  columns,
  children,
  onReorder,
  editable = true,
  tableView,
  widthControls,
  className,
  style,
  ...props
}: Props<K>) {
  const table = useRef<HTMLTableElement>(null);
  const preferences = useSignalTableLayout(
    editable ? tableView?.id : undefined,
    columns.map(c => c.id)
  );
  const { arranged, order, move } = useColumnOrder(
    columns,
    onReorder ? [] : preferences.order,
    onReorder ?? preferences.reorder
  );
  const active = editable && order.length > 1;
  const widths = widthControls?.widths ?? preferences.widths;
  const { sizes, preview, measure } = useSignalColumnSizes(table, columns, widths, style, active);
  return (
    <table
      aria-label={tableView?.label}
      {...props}
      ref={table}
      data-editable-columns={active || undefined}
      className={[styles.table, className].filter(Boolean).join(' ')}
      style={tableStyle(columns, order, sizes, active, style)}
    >
      <colgroup>
        {arranged.map(column => (
          <col key={column.id} style={{ width: Object.hasOwn(sizes, column.id) ? sizes[column.id] : column.width }} />
        ))}
      </colgroup>
      <thead>
        <tr ref={measure}>
          {arranged.map((column, index) => (
            <ResultHeader
              key={column.id}
              {...{ column, active, move }}
              layout={{ preview, commit: widthControls?.onResize ?? preferences.resize }}
              onMove={(id, direction) =>
                move(id, order[index + (direction === 'left' ? -1 : 1)], direction === 'right')
              }
            />
          ))}
        </tr>
      </thead>
      <RowOrder.Provider value={arranged}>{children}</RowOrder.Provider>
    </table>
  );
}

SignalResultTable.Row = ResultRow;
