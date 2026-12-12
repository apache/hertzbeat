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
import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { remotePageKey, remotePagePoint, remoteWheelDelta } from '@/shared/remote-browser/remote-page-input';
import type { BrowserOperatorState, OperatorInput } from '../model/browser-session-contract';
import styles from './browser-operator-surface.module.css';

type SurfaceProps = Pick<BrowserOperatorState, 'busy' | 'send'> & {
  image: string;
  width: number;
  height: number;
  origin?: string | undefined;
};
const keys = [
  'Tab',
  'Shift+Tab',
  'Enter',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'ControlOrMeta+A'
] as const;
const textLimit = 2048;

export function BrowserOperatorSurface(props: SurfaceProps) {
  const { t } = useTranslation();
  const hint = useId();
  const field = useRef<HTMLInputElement>(null);
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'error'>('loading');
  const blocked = props.busy || imageState !== 'ready';
  const capture = useOperatorCapture(props.send);
  useLayoutEffect(() => {
    const input = field.current;
    return () => {
      // Removing a focused field during composition need not fire blur.
      if (input) input.value = '';
    };
  }, [capture.active]);
  const hints = { loading: 'common.loading', ready: capture.hint, error: 'sessions.errors.OPERATOR_UNAVAILABLE' };
  useOperatorWheel(field, props.height, capture.dispatch);
  return (
    <>
      {props.origin && <p className={styles.origin}>{props.origin}</p>}
      <p id={hint} role="status" className={styles.hint}>
        {t(hints[imageState])}
      </p>
      <div
        className={styles.frame}
        style={{ maxWidth: `min(${props.width}px, calc(65dvh * ${props.width / props.height}))` }}
      >
        <img
          data-testid="operator-frame"
          alt={t('sessions.operator')}
          src={`data:image/jpeg;base64,${props.image}`}
          width={props.width}
          height={props.height}
          draggable={false}
          onLoad={() => setImageState('ready')}
          onError={() => {
            capture.release();
            setImageState('error');
          }}
        />
        <input
          ref={field}
          type="password"
          className={styles.input}
          aria-label={t('sessions.operatorSurface')}
          aria-describedby={hint}
          disabled={blocked}
          readOnly={!capture.active}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={textLimit}
          {...operatorEvents(capture, props, blocked)}
        />
      </div>
    </>
  );
}

function useOperatorCapture(send: BrowserOperatorState['send']) {
  const [mode, setMode] = useState<'idle' | 'active' | 'unconfirmed'>('idle');
  const unconfirmed = () => setMode('unconfirmed');
  const dispatch = async (input: OperatorInput) => {
    try {
      if (await send(input)) return;
    } catch {
      // A lost acknowledgement also requires the operator to inspect the page.
    }
    unconfirmed();
  };
  const text = (value: string) => {
    if (value.length > textLimit) unconfirmed();
    else if (value) void dispatch({ type: 'text', text: value });
  };
  const hints = {
    idle: 'sessions.operatorHint',
    active: 'sessions.operatorActiveHint',
    unconfirmed: 'sessions.operatorInputUnconfirmed'
  };
  return {
    active: mode === 'active',
    hint: hints[mode],
    activate: () => setMode('active'),
    release: () => setMode('idle'),
    dispatch,
    text
  };
}
type Capture = ReturnType<typeof useOperatorCapture>;

function operatorEvents(
  capture: Capture,
  frame: SurfaceProps,
  blocked: boolean
): InputHTMLAttributes<HTMLInputElement> {
  const commit = (field: HTMLInputElement) => {
    const value = field.value;
    field.value = '';
    if (!blocked && capture.active) capture.text(value);
  };
  return {
    onClick(event) {
      const point = remotePagePoint(event.currentTarget, event, frame);
      if (blocked || !point) return;
      event.currentTarget.focus({ preventScroll: true });
      capture.activate();
      void capture.dispatch({ type: 'click', ...point });
    },
    onKeyDown(event) {
      const key = remotePageKey(event, keys);
      if (blocked || !key || (!capture.active && key !== 'Enter')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!capture.active) return capture.activate();
      void capture.dispatch({ type: 'key', key });
      if (key === 'Escape') capture.release();
    },
    onInput(event) {
      if (blocked || !capture.active || !(event.nativeEvent as InputEvent).isComposing) commit(event.currentTarget);
    },
    onCompositionEnd(event) {
      commit(event.currentTarget);
    },
    onPaste(event) {
      event.preventDefault();
      if (!blocked && capture.active) capture.text(event.clipboardData.getData('text/plain'));
    },
    onDrop(event) {
      event.preventDefault();
    },
    onBlur: capture.release
  };
}

function useOperatorWheel(field: RefObject<HTMLInputElement>, height: number, dispatch: Capture['dispatch']) {
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (element.disabled || element.readOnly || event.ctrlKey) return;
      const delta = remoteWheelDelta(event, height);
      if (!delta) return;
      event.preventDefault();
      void dispatch({ type: 'scroll', delta });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [field, height, dispatch]);
}
