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

import { HolderOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useRef, type PointerEvent } from 'react';
import styles from './signal-result-table.module.css';

type Drop = ((source: string, target: string, after: boolean) => void) | undefined;
type Drag = { pointerId: number; x: number; target: HTMLElement | undefined; after: boolean };

function columnId(header: HTMLElement) {
  return header.querySelector<HTMLElement>('[data-column-drag]')?.dataset.columnDrag;
}

function dropTarget(handle: HTMLElement, x: number, y: number, id: string) {
  const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('th[scope="col"], [role="columnheader"]');
  if (
    !target ||
    target.closest('table, [role="grid"], [role="table"]') !== handle.closest('table, [role="grid"], [role="table"]')
  )
    return;
  const targetId = columnId(target);
  return targetId && targetId !== id ? target : undefined;
}

function useColumnDrag(id: string, onDrop: Drop) {
  const drag = useRef<Drag>();
  const clear = useCallback(() => {
    if (drag.current?.target) delete drag.current.target.dataset.dropSide;
    drag.current = undefined;
  }, []);
  useEffect(() => clear, [clear]);
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || drag.current || !onDrop) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    drag.current = { pointerId: event.pointerId, x: event.clientX, target: undefined, after: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.target) delete current.target.dataset.dropSide;
    current.target = undefined;
    if (Math.abs(event.clientX - current.x) < 4) return;
    current.target = dropTarget(event.currentTarget, event.clientX, event.clientY, id);
    if (!current.target) return;
    const bounds = current.target.getBoundingClientRect();
    current.after = event.clientX > bounds.left + bounds.width / 2;
    current.target.dataset.dropSide = current.after ? 'after' : 'before';
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    clear();
    event.currentTarget.releasePointerCapture(event.pointerId);
    const target = current.target && columnId(current.target);
    if (target) onDrop?.(id, target, current.after);
  };
  const cancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId === event.pointerId) clear();
  };
  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancel, onLostPointerCapture: cancel };
}

export function ColumnDragHandle({
  id,
  label,
  hint,
  onMove,
  onDrop
}: {
  id: string;
  label: string;
  hint: string | undefined;
  onMove: (columnId: string, direction: 'left' | 'right') => void;
  onDrop: Drop;
}) {
  const handlers = useColumnDrag(id, onDrop);
  return (
    <button
      type="button"
      className={styles.dragHandle}
      data-column-drag={id}
      aria-label={hint ? `${label}: ${hint}` : label}
      aria-keyshortcuts="ArrowLeft ArrowRight"
      title={hint}
      {...handlers}
      onClick={event => event.stopPropagation()}
      onDragStart={event => event.preventDefault()}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
        onMove(id, event.key === 'ArrowLeft' ? 'left' : 'right');
      }}
    >
      <HolderOutlined aria-hidden="true" />
    </button>
  );
}
