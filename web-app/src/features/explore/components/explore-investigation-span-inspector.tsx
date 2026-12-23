import type { SpanFilterControls } from '../model/explore-span-filter';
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

import { Button } from 'antd';
import { SpanEvidenceTabs } from './explore-span-evidence-tabs';
import {
  LeftOutlined,
  RightOutlined,
  FullscreenOutlined,
  FullscreenExitOutlined,
  CloseOutlined
} from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HertzBeatTraceGanttQueryOutcome } from '@/platform/perses';
import { formatShortLocalTime } from '@/shared/time';
import { investigationDurationNanoToMillis } from '../model/explore-investigation-model';
import { formatTraceDuration } from './trace-display';
import { spanErrorEvidence } from '../model/explore-error-evidence';
import styles from './explore-investigation-trace.module.css';
import { focusTraceInspector } from './explore-trace-inspector-focus';

type Span = NonNullable<Extract<HertzBeatTraceGanttQueryOutcome, { state: 'ready' }>['data']['spans']>[number];
type Props = SpanFilterControls & {
  span: Span;
  spans: Span[];
  focusRequest: { spanId: string } | undefined;
  onSelect: (id: string | undefined) => void;
  onClose: () => void;
  onOpenLogs?: (() => void) | undefined;
  evidenceCurrent: boolean;
};

export function InvestigationSpanInspector(props: Props) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(false);
  const error = spanErrorEvidence(props.span);
  const index = props.spans.findIndex(span => span.spanId === props.span.spanId);
  const { focusRequest, span } = props;
  const focused = useRef<typeof focusRequest>(undefined);
  useEffect(() => {
    // A route update can arrive after the inspector opens on the previous span.
    if (!ref.current || !focusRequest || focusRequest.spanId !== span.spanId) return;
    if (focused.current === focusRequest && document.activeElement !== ref.current) return;
    focused.current = focusRequest;
    return focusTraceInspector(ref.current);
  }, [focusRequest, span.spanId]);
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      role="region"
      aria-label={t('exploreInvestigation.trace.spanInspector')}
      className={styles.spanInspector}
      data-inspector-wide={wide}
      data-trace-inspector-focus
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          props.onClose();
        }
      }}
    >
      <InspectorHeader {...props} index={index} wide={wide} toggleWidth={() => setWide(value => !value)} />
      <SpanTiming span={props.span} />
      {error && (
        <p className={styles.spanError} aria-label={t('exploreInvestigation.errorDetail')} data-span-error-evidence>
          {error.message}
        </p>
      )}
      <SpanEvidenceTabs {...props} />
    </aside>
  );
}

function SpanTiming({ span }: { span: Span }) {
  const { t } = useTranslation();
  const fraction = (BigInt(span.startTimeUnixNano) % 1_000_000_000n).toString().padStart(9, '0');
  const exactStart = new Date(span.startTime).toISOString().replace(/\.\d{3}Z$/, `.${fraction}Z`);
  return (
    <div className={styles.spanTiming}>
      <span>
        {t('exploreInvestigation.trace.duration')}:{' '}
        <span title={`${span.durationNanos} ns`}>
          {formatTraceDuration(investigationDurationNanoToMillis(span.durationNanos))}
        </span>
      </span>
      <span>
        <span>{t('exploreInvestigation.trace.startTime')}</span>:{' '}
        <time
          dateTime={exactStart}
          title={exactStart}
          aria-label={exactStart}
          data-start-time-unix-nano={span.startTimeUnixNano}
        >
          {formatShortLocalTime(span.startTime, { date: true, milliseconds: true })}
        </time>
      </span>
    </div>
  );
}

function InspectorHeader(props: Props & { index: number; wide: boolean; toggleWidth: () => void }) {
  const { t } = useTranslation();
  const widthLabel = t(
    props.wide ? 'exploreInvestigation.trace.restoreWaterfall' : 'exploreInvestigation.trace.expandInspector'
  );
  return (
    <header className={styles.inspectorHeader}>
      <strong title={props.span.spanName ?? undefined}>
        {props.span.spanName ?? t('explore.perses.traceTable.unnamedSpan')}
      </strong>
      <div>
        {props.onOpenLogs && (
          <Button disabled={!props.evidenceCurrent} onClick={props.onOpenLogs}>
            {t('explore.relatedLogs')}
          </Button>
        )}
        <Button
          disabled={props.index <= 0}
          onClick={() => props.onSelect(props.spans[props.index - 1]?.spanId)}
          aria-label={t('exploreInvestigation.trace.previousSpan')}
          icon={<LeftOutlined />}
        />
        <Button
          disabled={props.index >= props.spans.length - 1}
          onClick={() => props.onSelect(props.spans[props.index + 1]?.spanId)}
          aria-label={t('exploreInvestigation.trace.nextSpan')}
          icon={<RightOutlined />}
        />
        <Button
          aria-label={widthLabel}
          title={widthLabel}
          aria-pressed={props.wide}
          onClick={props.toggleWidth}
          icon={props.wide ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
        />
        <Button
          onClick={props.onClose}
          aria-label={t('exploreInvestigation.trace.closeInspector')}
          icon={<CloseOutlined />}
        />
      </div>
    </header>
  );
}
