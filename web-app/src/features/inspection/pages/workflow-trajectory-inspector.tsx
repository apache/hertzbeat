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
import { Button, Tabs } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { trajectoryTechnicalDetail, type TrajectoryEntry } from '../model/workflow-trajectory-contract';
import type { WorkflowRun } from '../model/workflow-contract';
import { entryTitle, executionAction } from '../model/workflow-presentation';
import { TrajectoryTiming, TrajectoryInput, TrajectorySummary } from './workflow-trajectory-fields';
import { traceLane } from '../model/trajectory-layout';
import { LoginTrajectoryEvidence } from './workflow-login-evidence';
import { InspectionStepEvidence } from './workflow-run-inspector';

export function TrajectoryInspector({
  run,
  entry,
  position,
  close,
  openReport
}: {
  run: WorkflowRun;
  entry: TrajectoryEntry;
  position: number;
  close: () => void;
  openReport: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside
      className="inspection-trace__inspector"
      aria-label={t('inspection.trace.inspector')}
      data-tone={traceLane(entry)}
    >
      <InspectorHeader entry={entry} position={position} close={close} />
      <h3 title={entryTitle(t, entry)}>{entryTitle(t, entry)}</h3>
      <Tabs
        size="small"
        items={[
          {
            key: 'summary',
            label: t('inspection.trace.summary'),
            children: <TrajectorySummary run={run} entry={entry} openReport={openReport} />
          },
          { key: 'input', label: t('inspection.trace.input'), children: <TrajectoryInput entry={entry} /> },
          {
            key: 'output',
            label: t('inspection.trace.output'),
            children: (
              <>
                <LoginTrajectoryEvidence runId={run.id} steps={entry.steps ?? []} />
                <InspectionStepEvidence
                  runId={run.id}
                  entry={{ ...entry, steps: entry.steps?.filter(step => !step.evidence) }}
                  technical={false}
                />
              </>
            )
          },
          {
            key: 'timing',
            label: t('inspection.trace.timing'),
            children: <TrajectoryTiming entry={entry} />
          },
          {
            key: 'raw',
            label: t('inspection.execution.technical'),
            children: <pre>{JSON.stringify(trajectoryTechnicalDetail(entry), null, 2)}</pre>
          }
        ]}
      />
    </aside>
  );
}

function InspectorHeader({ entry, position, close }: { entry: TrajectoryEntry; position: number; close: () => void }) {
  const { t } = useTranslation();
  return (
    <header>
      <span className="inspection-trace__badge">{executionAction(t, entry.action)}</span>
      <span>{t('inspection.trace.stepNumber', { number: position })}</span>
      <Button
        type="text"
        size="small"
        icon={<CloseOutlined />}
        aria-label={t('inspection.trace.closeInspector')}
        onClick={close}
      />
    </header>
  );
}
