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

import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

type ResizeProps = {
  className: string | undefined;
  field: string;
  width: number;
  min: number;
  max: number;
  resize: (width: number) => void;
};

function keyboardWidth(key: string, { width, min, max }: ResizeProps, shift: boolean) {
  const step = shift ? 64 : 16;
  return {
    ArrowLeft: width - step,
    ArrowRight: width + step,
    Home: min,
    End: max
  }[key];
}

export function ColumnResizeHandle(props: ResizeProps) {
  const { className, field, width, min, max, resize } = props;
  const { t } = useTranslation();
  const drag = useRef<{ pointerId: number; x: number; width: number }>();
  const label = t('common.resizeColumn', { field });
  const cancel = () => {
    if (drag.current) resize(drag.current.width);
    drag.current = undefined;
  };
  return (
    <span
      className={className}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End"
      aria-label={label}
      title={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, x: event.clientX, width };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (start && start.pointerId === event.pointerId) resize(start.width + event.clientX - start.x);
      }}
      onPointerUp={event => {
        const start = drag.current;
        if (!start || start.pointerId !== event.pointerId) return;
        drag.current = undefined;
        resize(start.width + event.clientX - start.x);
      }}
      onPointerCancel={event => {
        if (event.pointerId === drag.current?.pointerId) cancel();
      }}
      onLostPointerCapture={event => {
        if (event.pointerId === drag.current?.pointerId) cancel();
      }}
      onKeyDown={event => {
        if (event.key === 'Enter') event.stopPropagation();
        if (event.key === 'Escape') {
          cancel();
          return;
        }
        const next = keyboardWidth(event.key, props, event.shiftKey);
        if (next === undefined) return;
        event.preventDefault();
        resize(next);
      }}
    />
  );
}
