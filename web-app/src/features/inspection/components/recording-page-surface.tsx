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
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { remotePageKey, remotePagePoint, remoteWheelDelta } from '@/shared/remote-browser/remote-page-input';
import {
  recordingPageKeys,
  type RecordingPageFrame,
  type RecordingPageSelection,
  type RecordingPageSend
} from '../model/recording-page-protocol';
import styles from './recording-workspace-browser.module.css';
import surface from './browser-workspace-drawer.module.css';

type Props = {
  frame: RecordingPageFrame;
  send: RecordingPageSend;
  selection?: RecordingPageSelection | null | undefined;
  disabled?: boolean;
};
export function RecordingPageSurface(props: Props) {
  return <LeasedPageSurface key={props.frame.leaseId} {...props} />;
}

function LeasedPageSurface({ frame, send, selection, disabled = false }: Props) {
  const { t } = useTranslation();
  const { input, attach } = useFrameInput();
  const [loaded, setLoaded] = useState('');
  const surfaceId = JSON.stringify([frame.id, frame.width, frame.height]);
  const blocked = disabled || loaded !== surfaceId;
  usePageWheel(input, frame, send, blocked);
  return (
    <div
      key={surfaceId}
      className={surface.frame}
      style={{
        aspectRatio: `${frame.width} / ${frame.height}`,
        width: `min(100%, ${(100 * frame.width) / frame.height}cqh)`
      }}
    >
      <img
        alt={t('inspection.browser.snapshot')}
        src={`data:image/jpeg;base64,${frame.image}`}
        draggable={false}
        onLoad={() => setLoaded(surfaceId)}
        onError={() => setLoaded('')}
      />
      <textarea
        data-tour-anchor="website"
        ref={attach}
        className={styles.pageInput}
        aria-label={t('inspection.browser.title')}
        disabled={disabled || !loaded}
        readOnly={blocked}
        tabIndex={blocked ? -1 : undefined}
        style={{ pointerEvents: blocked ? 'none' : undefined }}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={500}
        {...inputEvents(frame, send, blocked)}
      />
      {selection && (
        <PageSelection
          key={selection.token}
          selection={selection}
          disabled={blocked}
          choose={value => {
            send(frame, [{ type: 'select', token: selection.token, value }]);
            input.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}

function useFrameInput() {
  const input = useRef<HTMLTextAreaElement | null>(null);
  const restoreFocus = useRef(false);
  const attach = useCallback((next: HTMLTextAreaElement | null) => {
    const previous = input.current;
    if (previous) {
      // An unfinished composition belongs to the outgoing document.
      restoreFocus.current = previous === document.activeElement && !previous.value;
      previous.value = '';
    }
    input.current = next;
    if (next && restoreFocus.current) next.focus({ preventScroll: true });
  }, []);
  return { input, attach };
}

function inputEvents(
  frame: RecordingPageFrame,
  send: RecordingPageSend,
  blocked: boolean
): React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  const commit = (element: HTMLTextAreaElement) => {
    const text = element.value;
    element.value = '';
    if (!blocked && text && text.length <= 500) send(frame, [{ type: 'text', text }]);
  };
  return {
    onClick(event) {
      const point = remotePagePoint(event.currentTarget, event, frame);
      if (!blocked && point)
        send(frame, [
          { type: 'pointerDown', ...point },
          { type: 'pointerUp', ...point }
        ]);
    },
    onKeyDown(event) {
      const key = remotePageKey(event, recordingPageKeys);
      if (!key || blocked) return;
      event.preventDefault();
      event.stopPropagation();
      send(frame, [{ type: 'key', key }]);
    },
    onChange(event) {
      if (!(event.nativeEvent as InputEvent).isComposing) commit(event.currentTarget);
    },
    onCompositionEnd(event) {
      commit(event.currentTarget);
    }
  };
}

function PageSelection({
  selection,
  disabled,
  choose
}: {
  selection: RecordingPageSelection;
  disabled: boolean;
  choose: (value: string) => void;
}) {
  const ref = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <select
      ref={ref}
      className={styles.pageSelection}
      aria-label={selection.label}
      disabled={disabled}
      defaultValue=""
      onChange={event => {
        const option = selection.options[event.currentTarget.selectedIndex - 1];
        if (option && !option.disabled) choose(option.value);
      }}
    >
      <option value="" disabled>
        {selection.label}
      </option>
      {selection.options.map((option, index) => (
        <option key={index} value={index} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function usePageWheel(
  input: React.RefObject<HTMLTextAreaElement>,
  frame: RecordingPageFrame,
  send: RecordingPageSend,
  blocked: boolean
) {
  useEffect(() => {
    const element = input.current;
    if (!element || blocked) return;
    const wheel = (event: WheelEvent) => {
      const point = remotePagePoint(element, event, frame);
      if (!point || event.ctrlKey) return;
      event.preventDefault();
      const deltaY = remoteWheelDelta(event, frame.height);
      if (deltaY) send(frame, [{ type: 'wheel', ...point, deltaY }]);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [input, frame, send, blocked]);
}
