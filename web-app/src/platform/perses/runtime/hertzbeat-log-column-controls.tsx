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

import { useRef, type PointerEvent } from 'react';
import { MAX_LOG_COLUMN_WIDTH, MIN_LOG_COLUMN_WIDTH } from '../model/log-column';
import styles from './signal-result-table.module.css';

type Props = {
  label: string;
  onPreview: (width: number | undefined) => void;
  onCommit: (width: number) => void;
  onAutoSize?: () => Promise<number>;
};

function boundedColumnWidth(width: number) {
  return Math.round(Math.max(MIN_LOG_COLUMN_WIDTH, Math.min(MAX_LOG_COLUMN_WIDTH, width)));
}

function keyWidth(key: string, width: number, shift: boolean) {
  const step = shift ? 64 : 16;
  const widths: Record<string, number> = {
    ArrowLeft: width - step,
    ArrowRight: width + step,
    Home: MIN_LOG_COLUMN_WIDTH,
    End: MAX_LOG_COLUMN_WIDTH
  };
  return widths[key];
}

function headerWidth(handle: HTMLButtonElement) {
  return handle.closest('th[scope="col"], [role="columnheader"]')!.getBoundingClientRect().width;
}

export function ColumnResizeHandle({ label, onPreview, onCommit, onAutoSize }: Props) {
  const drag = useRef<{ pointerId: number; x: number; initial: number; width: number }>();
  const cancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = undefined;
    onPreview(undefined);
  };
  const autoSize = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (onAutoSize) onCommit(boundedColumnWidth(await onAutoSize()));
  };
  return (
    <button
      type="button"
      className={styles.resizeHandle}
      data-column-resize
      aria-label={label}
      title={label}
      aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End"
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => void autoSize(event)}
      onDragStart={event => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.focus();
        const width = headerWidth(event.currentTarget);
        drag.current = { pointerId: event.pointerId, x: event.clientX, initial: width, width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (!drag.current || drag.current.pointerId !== event.pointerId) return;
        drag.current.width = boundedColumnWidth(drag.current.initial + event.clientX - drag.current.x);
        onPreview(drag.current.width);
      }}
      onPointerUp={event => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        drag.current = undefined;
        event.currentTarget.releasePointerCapture(event.pointerId);
        if (current.width !== current.initial) onCommit(current.width);
        onPreview(undefined);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={event => {
        const width = headerWidth(event.currentTarget);
        const next = keyWidth(event.key, width, event.shiftKey);
        if (next == null) return;
        event.preventDefault();
        event.stopPropagation();
        onCommit(boundedColumnWidth(next));
      }}
    />
  );
}
