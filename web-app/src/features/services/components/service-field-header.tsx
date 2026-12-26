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

import { HolderOutlined } from '@ant-design/icons';
import { Dropdown } from 'antd';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ColumnResizeHandle } from '@/shared/operational-page/column-resize-handle';
import { maxServiceColumnWidth, minServiceColumnWidth } from './use-service-table-layout';
import styles from './service-directory-table.module.css';
type FieldProps = {
  sortable: boolean;
  columnKey: string;
  field: string;
  width: number;
  index: number;
  count: number;
  move: (step: number) => void;
  reset: () => void;
  resize: (width: number) => void;
  startDrag: () => void;
  endDrag: () => void;
};

export function FieldHeader(props: FieldProps) {
  const { sortable, columnKey, field, width, index, count } = props;
  const { t } = useTranslation();
  const grip = useRef<HTMLSpanElement>(null);
  return (
    <>
      <Dropdown
        autoFocus
        trigger={['click']}
        menu={{
          items: [
            { key: 'left', label: t('common.columns.moveLeft', { field }), disabled: index === 0 },
            { key: 'right', label: t('common.columns.moveRight', { field }), disabled: index === count - 1 },
            { key: 'reset', label: t('common.columns.reset') }
          ],
          onClick: ({ key, domEvent }) => {
            domEvent.stopPropagation();
            if (key === 'reset') props.reset();
            else props.move(key === 'left' ? -1 : 1);
          }
        }}
      >
        <button
          type="button"
          draggable
          className={styles.field}
          data-handle-only={sortable}
          aria-label={field}
          onClick={event => event.stopPropagation()}
          data-field={columnKey}
          aria-keyshortcuts="ArrowLeft ArrowRight"
          aria-haspopup="menu"
          title={`${field} · ${t('common.columns.reorderHint')}`}
          onDragStart={event => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', columnKey);
            if (grip.current) event.dataTransfer.setDragImage(grip.current, 0, grip.current.offsetHeight + 8);
            props.startDrag();
          }}
          onDragEnd={props.endDrag}
          onKeyDown={event => moveHeader(event, props.move)}
        >
          <HolderOutlined ref={grip} aria-hidden />
          {!sortable && <span>{field}</span>}
        </button>
      </Dropdown>
      {sortable && <span className={styles.fieldLabel}>{field}</span>}
      <ColumnResizeHandle
        className={styles.edge}
        min={minServiceColumnWidth}
        max={maxServiceColumnWidth}
        field={field}
        width={width}
        resize={props.resize}
      />
    </>
  );
}

function moveHeader(event: React.KeyboardEvent<HTMLButtonElement>, move: (step: number) => void) {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  move(event.key === 'ArrowLeft' ? -1 : 1);
}
