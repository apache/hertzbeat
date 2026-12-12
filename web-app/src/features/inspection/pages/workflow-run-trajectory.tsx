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
import type { TFunction } from 'i18next';
import { Alert } from 'antd';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TrajectoryEntry } from '../model/workflow-trajectory-contract';
import type { WorkflowRun } from '../model/workflow-contract';
import { entryTitle, executionAction, executionState } from '../model/workflow-presentation';
import { isInvocationLifecycle } from '../model/invocation-groups';
import { traceModelRequests } from '../model/trajectory-layout';
import { TimingOverview } from './workflow-timing-overview';
import { TrajectoryLedger } from './workflow-trajectory-ledger';
import { TrajectoryHeader, TrajectoryTools } from './workflow-trajectory-tools';
import { TrajectoryInspector } from './workflow-trajectory-inspector';
import { PracticeTrialEvidence } from './practice-trial-evidence';
import '../flowgram/workflow-trajectory.css';

type TrajectoryProps = {
  run: WorkflowRun;
  name: string;
  entries: TrajectoryEntry[];
  evidenceStatus?: 'pending' | 'error' | 'success';
  selected: string | undefined;
  select: (id: string | undefined) => void;
  close: () => void;
  backAction: ReactNode;
  openBrowser?: (() => void) | undefined;
  openReport: (nodeRunId?: string) => void;
};

export function WorkflowTrajectory(props: TrajectoryProps) {
  const { run, name, entries, evidenceStatus = 'success', selected, select, openReport, ...headerActions } = props;
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const focused = entries.find(entry => entry.nodeRunId === selected);
  const visible = searchEntries(entries, search, t);
  const showLedger = entries.length > 0 || evidenceStatus === 'success';
  const duration = run.startedAt != null && run.finishedAt != null ? run.finishedAt - run.startedAt : undefined;
  const requests = traceModelRequests(entries);
  return (
    <section className="inspection-trace" aria-label={t('inspection.execution.trajectory')}>
      <TrajectoryHeader
        name={name}
        version={run.workflowRef.split('@').at(-1)}
        openReport={() => openReport()}
        {...headerActions}
      />
      {evidenceStatus === 'success' && (
        <PracticeTrialEvidence run={run} entries={entries} selected={selected} select={select} />
      )}
      <TrajectoryTools
        duration={duration}
        requests={requests}
        collapsed={collapsed}
        toggle={() => setCollapsed(value => !value)}
        search={search}
        setSearch={setSearch}
      />
      <TimingOverview
        entries={entries.filter(entry => !isInvocationLifecycle(entry))}
        selected={selected}
        select={select}
      />
      {evidenceStatus === 'error' && <Alert type="error" message={t('inspection.execution.loadFailed')} />}
      <div className="inspection-trace__body" data-inspector={Boolean(focused)}>
        {showLedger && (
          <TrajectoryLedger run={run} entries={visible} selected={selected} select={select} collapsed={collapsed} />
        )}
        {!showLedger && evidenceStatus === 'pending' && (
          <p className="inspection-trace__empty" role="status">
            {t('common.loading')}
          </p>
        )}
        {focused && (
          <TrajectoryInspector
            key={focused.nodeRunId}
            run={run}
            entry={focused}
            position={entries.indexOf(focused) + 1}
            close={() => select(undefined)}
            openReport={() => openReport(focused.nodeRunId)}
          />
        )}
      </div>
    </section>
  );
}

function searchEntries(entries: TrajectoryEntry[], search: string, t: TFunction) {
  const query = search.toLowerCase();
  return entries.filter(entry =>
    [
      entryTitle(t, entry),
      executionAction(t, entry.action),
      executionState(t, entry.outcome ?? entry.state),
      entry.expected,
      entry.target,
      entry.text
    ]
      .join(' ')
      .toLowerCase()
      .includes(query)
  );
}
