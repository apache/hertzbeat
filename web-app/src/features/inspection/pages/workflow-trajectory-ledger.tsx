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
import { RightOutlined } from '@ant-design/icons';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  entryTitle,
  executionAction,
  executionDuration,
  executionState,
  executionRevision,
  executionStepState,
  executionTime
} from '../model/workflow-presentation';
import { isInvocationLifecycle } from '../model/invocation-groups';
import { traceGroups, traceLane } from '../model/trajectory-layout';
import type { ReportEntry } from '../model/workflow-report-contract';
import type { WorkflowRun } from '../model/workflow-contract';

export function TrajectoryLedger({
  run,
  entries,
  selected,
  select,
  collapsed
}: {
  run: WorkflowRun;
  entries: ReportEntry[];
  selected: string | undefined;
  select: (id: string) => void;
  collapsed: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="inspection-trace__ledger" role="list" aria-label={t('inspection.trace.steps')}>
      <LedgerGroups groups={traceGroups(entries)} run={run} selected={selected} select={select} collapsed={collapsed} />
      {!entries.length && <p className="inspection-trace__empty">{t('inspection.execution.noEvidence')}</p>}
    </div>
  );
}
function LedgerGroups({
  groups,
  run,
  selected,
  select,
  collapsed,
  parent
}: {
  groups: ReturnType<typeof traceGroups>;
  run: WorkflowRun;
  selected: string | undefined;
  select: (id: string) => void;
  collapsed: boolean;
  parent?: string;
}) {
  const { t } = useTranslation();
  const visible = groups.filter(group =>
    parent ? group.parentId === parent : !group.parentId || !groups.some(item => item.id === group.parentId)
  );
  return visible.map(group => (
    <details key={group.id} className="inspection-trace__group" open={!collapsed} data-invocation={group.invocationId}>
      <summary className="inspection-trace__group-label">
        {t(group.reference === run.workflowRef ? 'inspection.execution.rootFlow' : 'inspection.execution.childFlow')}
        <span>{executionRevision(t, group.reference)}</span>
        <span>
          {group.invocationId
            ? t('inspection.trace.invocation', { index: group.index })
            : t('inspection.trace.legacyGroup')}
        </span>
        {group.entries.filter(isInvocationLifecycle).map(entry => (
          <span key={entry.nodeRunId} data-state={entry.state}>
            {executionState(t, entry.state)}
          </span>
        ))}
      </summary>
      {group.entries
        .filter(entry => !isInvocationLifecycle(entry))
        .map(entry => (
          <LedgerRow
            key={entry.nodeRunId}
            entry={entry}
            selected={selected === entry.nodeRunId}
            select={() => select(entry.nodeRunId)}
          />
        ))}
      <LedgerGroups
        groups={groups}
        run={run}
        selected={selected}
        select={select}
        collapsed={collapsed}
        parent={group.id}
      />
    </details>
  ));
}
function LedgerRow({ entry, selected, select }: { entry: ReportEntry; selected: boolean; select: () => void }) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const state = entry.outcome ?? entry.state;
  const preview = entry.observed || entry.text || entry.expected || entry.target || '';
  return (
    <div role="listitem" className="inspection-trace__record" data-selected={selected} data-tone={traceLane(entry)}>
      <div className="inspection-trace__row">
        <div className="inspection-trace__gutter">
          {Boolean(entry.steps?.length) && (
            <button
              type="button"
              aria-label={t('inspection.trace.toggleSteps')}
              aria-expanded={expanded}
              onClick={() => setExpanded(value => !value)}
            >
              <RightOutlined data-hb-disclosure-chevron aria-hidden />
            </button>
          )}
        </div>
        <button type="button" className="inspection-trace__record-select" aria-pressed={selected} onClick={select}>
          <span className="inspection-trace__badge">{executionAction(t, entry.action)}</span>
          <strong title={entryTitle(t, entry)}>{entryTitle(t, entry)}</strong>
          <span className="inspection-trace__preview">{preview}</span>
          <span className="inspection-trace__state" data-state={state}>
            {executionState(t, state)}
          </span>
          <time title={executionTime(i18n.language, entry.createdAt)}>
            {executionDuration(i18n.language, entry.durationMs)}
          </time>
        </button>
      </div>
      {Boolean(entry.steps?.length) && (
        <DisclosureContent open={expanded}>
          {() =>
            entry.steps?.map(step => (
              <button type="button" key={step.index} className="inspection-trace__step-row" onClick={select}>
                <span className="inspection-trace__step-index">{step.index >= 0 ? step.index + 1 : '·'}</span>
                <span className="inspection-trace__badge">
                  {t(`inspection.execution.step.${step.type}`, {
                    defaultValue: t('inspection.execution.step.unknown')
                  })}
                </span>
                <span className="inspection-trace__preview">{step.instruction}</span>
                <span className="inspection-trace__state" data-state={step.status}>
                  {executionStepState(t, step.type, step.status)}
                </span>
                <time>{executionDuration(i18n.language, step.durationMs)}</time>
              </button>
            ))
          }
        </DisclosureContent>
      )}
    </div>
  );
}
