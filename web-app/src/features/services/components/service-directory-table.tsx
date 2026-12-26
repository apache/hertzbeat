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

import { FieldHeader } from './service-field-header';
import { Table, type TableProps } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useLayoutEffect, useRef, useState, type ThHTMLAttributes, type DragEvent } from 'react';
import { useNarrowServiceTable, type ServiceTableLayout } from './use-service-table-layout';
import styles from './service-directory-table.module.css';

export type ServiceColumn<Row> = ColumnType<Row> & { key: string; title: string };
type TableSetup<Row extends object> = Pick<TableProps<Row>, 'rowKey' | 'dataSource' | 'pagination' | 'onChange'> & {
  columns: ServiceColumn<Row>[];
  compact?: boolean;
  layout: ServiceTableLayout;
};

type DropSide = { key: string; after: boolean };

function dropAfter(event: DragEvent<HTMLTableCellElement>) {
  const { left, width } = event.currentTarget.getBoundingClientRect();
  return event.clientX > left + width / 2;
}

export function ServiceDirectoryTable<Row extends object>({ columns, layout, compact, ...table }: TableSetup<Row>) {
  const narrow = useNarrowServiceTable();
  const container = useRef<HTMLDivElement>(null);
  const focusAfterMoveRef = useRef<string>();
  const [identity, ...fields] = columns;
  const keys = [...new Set([...layout.order, ...fields.map(column => column.key)])];
  const drag = useHeaderDrag((source, target, after) => layout.move(keys, source, target, after));
  useMovedHeaderFocus(container, focusAfterMoveRef, layout.order);
  if (compact) return <Table<Row> {...table} size="small" tableLayout="fixed" columns={columns} />;
  const configured = keys.flatMap((key, index) => {
    const column = fields.find(field => field.key === key);
    if (!column) return [];
    const width = layout.widths[key] ?? Number(column.width);
    const move = (step: number) => {
      const target = keys[index + step];
      if (!target) return;
      focusAfterMoveRef.current = key;
      layout.move(keys, key, target, step > 0);
    };
    return [
      {
        ...column,
        width,
        onHeaderCell: () => ({ 'data-field-title': column.title, 'aria-label': column.title, ...drag.header(key) }),
        title: (
          <FieldHeader
            sortable={!!column.sorter}
            columnKey={key}
            field={column.title}
            width={width}
            index={index}
            count={keys.length}
            move={move}
            reset={() => {
              focusAfterMoveRef.current = key;
              layout.reset();
            }}
            resize={value => layout.resize(key, value)}
            startDrag={() => drag.start(key)}
            endDrag={drag.end}
          />
        )
      }
    ];
  });
  const { viewport, tableWidth } = resizedTableWidth(configured, fields);
  return (
    <div ref={container} className={styles.table} style={{ width: viewport }}>
      <Table<Row>
        {...table}
        components={headerComponents}
        showSorterTooltip={{ target: 'sorter-icon' }}
        size="small"
        tableLayout="fixed"
        columns={tableColumns(identity, configured, narrow)}
        scroll={{ x: tableWidth }}
      />
    </div>
  );
}

function resizedTableWidth(configured: { width: number }[], fields: { width?: number | string | undefined }[]) {
  const minimumIdentityWidth = 172;
  const fieldWidth = configured.reduce((total, field) => total + field.width, 0);
  const defaultFieldWidth = fields.reduce((total, field) => total + Number(field.width), 0);
  const minimum = minimumIdentityWidth + fieldWidth;
  const growth = fieldWidth - defaultFieldWidth;
  // Ant scroll tables fill their viewport. Shrink the viewport too, or released space widens the pinned column.
  return growth < 0
    ? { viewport: `min(100%, max(${minimum}px, calc(100% - ${-growth}px)))`, tableWidth: minimum }
    : { viewport: undefined, tableWidth: `max(${minimum}px, calc(100% + ${growth}px))` };
}

function useHeaderDrag(move: (source: string, target: string, after: boolean) => void) {
  const [source, setSource] = useState<string>();
  const [side, setSide] = useState<DropSide>();
  const end = () => {
    setSource(undefined);
    setSide(undefined);
  };
  const header = (key: string) => ({
    'data-column-drop-target': source && key !== source ? true : undefined,
    'data-drop-side': side?.key === key ? (side.after ? 'after' : 'before') : undefined,
    onDragOver: (event: DragEvent<HTMLTableCellElement>) => {
      if (!source || source === key) return;
      event.preventDefault();
      setSide({ key, after: dropAfter(event) });
    },
    onDragLeave: () => setSide(undefined),
    onDrop: (event: DragEvent<HTMLTableCellElement>) => {
      if (!source) return;
      event.preventDefault();
      move(source, key, dropAfter(event));
      end();
    }
  });
  return { start: setSource, end, header };
}

function useMovedHeaderFocus(
  container: React.RefObject<HTMLDivElement>,
  focusAfterMoveRef: React.MutableRefObject<string | undefined>,
  order: string[]
) {
  useLayoutEffect(() => {
    if (focusAfterMoveRef.current)
      container.current?.querySelector<HTMLElement>(`button[data-field="${focusAfterMoveRef.current}"]`)?.focus();
    focusAfterMoveRef.current = undefined;
  }, [order, container, focusAfterMoveRef]);
}

// Ant derives an empty accessible name for custom sortable headings. Preserve the column title.
function ServiceHeaderCell(props: ThHTMLAttributes<HTMLTableCellElement> & { 'data-field-title'?: string }) {
  return <th {...props} aria-label={props['data-field-title'] ?? props['aria-label']} />;
}
const headerComponents = { header: { cell: ServiceHeaderCell } };

function tableColumns<Row extends object>(
  identity: ServiceColumn<Row> | undefined,
  configured: ColumnType<Row>[],
  narrow: boolean
) {
  if (!identity) return configured;
  return [
    { ...identity, ...(narrow && { fixed: false }), onHeaderCell: () => ({ 'aria-label': identity.title }) },
    ...configured
  ];
}
