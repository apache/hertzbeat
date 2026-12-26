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

import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServiceProfileGraph } from '../model/service-profiling';
import styles from './service-profiling.module.css';

type Frame = ServiceProfileGraph['frames'][number];

type Props = { graph: ServiceProfileGraph; unit: string; focusFrame?: string | undefined };

export function ServiceProfileChart({ graph, unit, focusFrame }: Props) {
  const { t } = useTranslation();
  const focusIndex = focusFrame ? largestOccurrence(graph.frames, focusFrame) : -1;
  const [selection, select] = useState(() => (focusIndex >= 0 ? focusIndex : hottestFrame(graph.frames)));
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const rows = rowsByDepth(graph.frames);
  const selected = graph.frames[selection];
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const next = index + (event.key === 'ArrowRight' ? 1 : -1);
    const button = buttons.current.get(next);
    if (button) {
      event.preventDefault();
      button.focus();
    }
  };
  return (
    <>
      {focusFrame && focusIndex < 0 && (
        <p role="status">{t('services.profileInsights.missingFrame', { frame: focusFrame })}</p>
      )}
      <div className={styles.flameGraph} role="group" aria-label={t('services.profiling.flameGraph')}>
        {Array.from(rows, ([depth, entries]) => (
          <div key={depth} className={styles.profileRow}>
            {entries.map(([index, frame]) => (
              <button
                key={index}
                type="button"
                className={styles.frame}
                ref={element => {
                  if (element) buttons.current.set(index, element);
                  else buttons.current.delete(index);
                }}
                autoFocus={focusIndex === index}
                tabIndex={selection === index ? 0 : -1}
                aria-pressed={selection === index}
                aria-label={frame.name}
                title={frame.name}
                style={{
                  insetInlineStart: (100 * frame.start) / graph.total + '%',
                  inlineSize: (100 * frame.total) / graph.total + '%'
                }}
                onClick={() => select(index)}
                onFocus={() => select(index)}
                onKeyDown={event => move(event, index)}
              >
                <span>{frame.name}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {selected && <FrameDetails frame={selected} total={graph.total} unit={unit} />}
    </>
  );
}

function largestOccurrence(frames: Frame[], name: string) {
  return frames.reduce(
    (best, frame, i) => (frame.name === name && frame.total > (frames[best]?.total ?? 0) ? i : best),
    -1
  );
}

function hottestFrame(frames: Frame[]) {
  return frames.reduce((chosen, frame, index) => (frame.self > (frames[chosen]?.self ?? 0) ? index : chosen), 0);
}

function rowsByDepth(frames: Frame[]) {
  const rows = new Map<number, [number, Frame][]>();
  for (const [index, frame] of frames.entries()) {
    const existing = rows.get(frame.depth);
    if (existing) existing.push([index, frame]);
    else rows.set(frame.depth, [[index, frame]]);
  }
  return rows;
}

function FrameDetails({ frame, total, unit }: { frame: Frame; total: number; unit: string }) {
  const { t, i18n } = useTranslation();
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 });
  const measure = (value: number) => formatProfileWeight(value, unit, i18n.language);
  return (
    <dl className={styles.frameDetails}>
      <dt>{t('services.profiling.function')}</dt>
      <dd>{frame.name}</dd>
      <dt>{t('services.profiling.inclusive')}</dt>
      <dd>
        {measure(frame.total)} · {percent.format(frame.total / total)}
      </dd>
      <dt>{t('services.profiling.self')}</dt>
      <dd>
        {measure(frame.self)} · {percent.format(frame.self / total)}
      </dd>
      <dt>{t('services.profiling.allSamples')}</dt>
      <dd>{measure(total)}</dd>
    </dl>
  );
}

function formatProfileWeight(value: number, unit: string, locale: string) {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  if (unit === 'nanoseconds' || unit === 'microseconds' || unit === 'milliseconds') {
    const seconds = value / { nanoseconds: 1e9, microseconds: 1e6, milliseconds: 1e3 }[unit];
    if (seconds >= 1) return number.format(seconds) + ' s';
    if (seconds >= 0.001 || seconds === 0) return number.format(seconds * 1000) + ' ms';
    return number.format(seconds * 1e6) + ' µs';
  }
  if (unit === 'bytes') {
    if (value >= 1024 * 1024) return number.format(value / (1024 * 1024)) + ' MiB';
    if (value >= 1024) return number.format(value / 1024) + ' KiB';
    return number.format(value) + ' B';
  }
  return number.format(value) + (unit === 'count' ? '' : ' ' + unit);
}
