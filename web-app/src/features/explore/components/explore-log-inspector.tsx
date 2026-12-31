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

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LogColumnControls } from '../model/explore-log-columns';
import type { LogInspectorAnalysisControls } from '../model/explore-log-inspector-analysis';
import type { LogInspectorFilterControls } from '../model/explore-log-inspector-filter';
import type { LogRow } from '../model/explore-signal-contract';
import { useLogRecordCopy } from './explore-evidence-copy';
import { LogCopyStatus } from './explore-log-record-copy';
import { InspectorContent, type InspectorMode } from './explore-log-inspector-content';
import { prettyJsonSource } from '@/core/json-source';
import { InspectorRecordSummary } from './explore-log-record-summary';
import { InspectorHeader } from './explore-log-inspector-header';
import { logInspectorFields } from './explore-log-inspector-model';
import { useLogPanelDismiss } from './use-log-panel-dismiss';
import styles from './explore-log-inspector.module.css';
import { traceActionReason } from './log-trace-action';

type Props = LogInspectorFilterControls &
  LogInspectorAnalysisControls & {
    context?: ReactNode;
    findingActions?: ReactNode;
    recordSource?: string | undefined;
    timeZone?: string | undefined;
    scopeHint?: string | undefined;
    logColumns?: LogColumnControls | undefined;
    id: string;
    nested?: boolean;
    row: LogRow;
    pending?: boolean | undefined;
    calculatedValues?: Record<string, string | number | boolean | null> | undefined;
    selectedIndex: number | undefined;
    rowCount: number;
    pageIndex?: number | undefined;
    totalPages?: number | undefined;
    evidenceCurrent: boolean;
    onSelectIndex: (index: number) => void;
    onInvestigate?: (() => void) | undefined;
    onOpenTrace?: (() => void) | undefined;
    onClose: () => void;
  };

export function ExploreLogInspector(props: Props) {
  const { t } = useTranslation();
  const inspectorRef = useRef<HTMLElement>(null);
  useLogPanelDismiss(inspectorRef, props.nested ? undefined : props.onClose);
  useEffect(() => inspectorRef.current?.focus(), []);
  const [mode, setMode] = useState<InspectorMode>('fields');
  const activeMode = mode === 'context' && props.context == null ? 'fields' : mode;
  const json = useMemo(
    () => (props.recordSource ? prettyJsonSource(props.recordSource) : JSON.stringify(props.row, null, 2)),
    [props.row, props.recordSource]
  );
  const fields = useMemo(() => logInspectorFields(props.row), [props.row]);
  const { copy, status, sequence, onCopyKey } = useLogRecordCopy(json, props.evidenceCurrent);
  return (
    <>
      {props.nested && (
        <div className={styles.backdrop} data-log-inspector-backdrop aria-hidden="true" onClick={props.onClose} />
      )}
      <aside
        ref={inspectorRef}
        tabIndex={-1}
        id={props.id}
        className={styles.inspector}
        role="dialog"
        aria-modal="false"
        aria-label={t('explore.perses.logInspector')}
        aria-busy={props.pending || undefined}
        data-card-depth="1"
        onKeyDown={event => {
          onCopyKey(event);
          handleInspectorKeyDown(event, props);
        }}
      >
        <InspectorHeader
          {...props}
          traceReason={traceActionReason(props.row.traceId, props.evidenceCurrent, Boolean(props.onOpenTrace))}
          onCopy={() => void copy()}
        />
        <InspectorRecordSummary
          row={props.row}
          timeZone={props.timeZone}
          recordSource={props.recordSource}
          evidenceCurrent={props.evidenceCurrent}
        />
        {props.findingActions}
        {props.scopeHint && <p className={styles.scopeHint}>{props.scopeHint}</p>}
        <CalculatedInspectorValues values={props.calculatedValues} />
        <InspectorEvidenceContent {...{ props, activeMode, setMode, json, fields }} />
        <LogCopyStatus status={status} sequence={sequence} />
      </aside>
    </>
  );
}

function CalculatedInspectorValues({ values }: { values: Props['calculatedValues'] }) {
  if (!values) return null;
  return (
    <dl>
      {Object.entries(values).map(([name, value]) => (
        <div key={name}>
          <dt>#{name}</dt>
          <dd>{value == null ? '—' : String(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function handleInspectorKeyDown(event: React.KeyboardEvent<HTMLElement>, props: Props) {
  // A modal or menu rendered through a portal owns Escape, even inside a transaction drawer.
  if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) {
    if (event.key === 'Escape') event.stopPropagation();
    return;
  }
  if (event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    return props.onClose();
  }
  navigateRecord(event, props);
}

function navigateRecord(event: React.KeyboardEvent<HTMLElement>, props: Props) {
  if (!props.evidenceCurrent || event.target !== event.currentTarget) return;
  const offset = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (offset === 0 || props.selectedIndex == null) return;
  event.preventDefault();
  event.stopPropagation();
  props.onSelectIndex(props.selectedIndex + offset);
}

function InspectorEvidenceContent({
  props,
  activeMode,
  setMode,
  json,
  fields
}: {
  props: Props;
  activeMode: InspectorMode;
  setMode: (mode: InspectorMode) => void;
  json: string;
  fields: ReturnType<typeof logInspectorFields>;
}) {
  return (
    <InspectorContent
      context={props.context}
      logColumns={props.logColumns}
      mode={activeMode}
      onModeChange={setMode}
      json={json}
      fields={fields}
      row={props.row}
      recordSource={props.recordSource}
      allowCalculatedField={props.evidenceCurrent}
      onAnalyzeLogField={props.onAnalyzeLogField}
      logAnalysisDisabledReason={props.evidenceCurrent ? props.logAnalysisDisabledReason : 'unavailable'}
      logFilterDraft={props.logFilterDraft}
      logFilterScope={props.logFilterScope}
      logFilterPending={props.logFilterPending}
      onApplyLogFilters={props.evidenceCurrent ? props.onApplyLogFilters : undefined}
      onAddLogFilter={props.evidenceCurrent ? props.onAddLogFilter : undefined}
    />
  );
}
