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
import { Button } from 'antd';
import { InspectionScreenshot } from './workflow-screenshot';
import { executionState, executionDuration, executionError, executionTime } from '../model/workflow-presentation';
import type { WorkflowRun } from '../model/workflow-contract';
import { useTranslation } from 'react-i18next';
import type { ReportEntry } from '../model/workflow-report-contract';
export function TrajectoryFields({ items }: { items: [string, string | number | undefined | null][] }) {
  return (
    <dl className="inspection-trace__fields">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || value === 0 ? value : '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
export function TrajectoryInput({ entry }: { entry: ReportEntry }) {
  const { t } = useTranslation();
  return (
    <>
      <TrajectoryFields
        items={[
          [t('inspection.targetUrl'), entry.target],
          [t('inspection.trace.expected'), entry.expected]
        ]}
      />
      {entry.steps?.map(step => (
        <section className="inspection-trace__content" key={step.index}>
          <h4>
            {step.index >= 0 ? `${step.index + 1}. ` : ''}
            {t(`inspection.execution.step.${step.type}`, { defaultValue: t('inspection.execution.step.unknown') })}
          </h4>
          <p>{step.instruction}</p>
        </section>
      ))}
    </>
  );
}

export function TrajectorySummary({
  run,
  entry,
  openReport
}: {
  run: WorkflowRun;
  entry: ReportEntry;
  openReport: () => void;
}) {
  const { t, i18n } = useTranslation();
  const state = executionState(t, entry.outcome ?? entry.state);
  const hierarchy =
    entry.workflowRef === run.workflowRef ? 'inspection.execution.rootFlow' : 'inspection.execution.childFlow';
  const failedPhase = entry.steps?.filter(step => step.index < 0 && step.status === 'FAILED').at(-1);
  return (
    <>
      <TrajectoryFields
        items={[
          [t('inspection.trace.hierarchy'), t(hierarchy)],
          [t('inspection.execution.result'), state],
          ...(failedPhase
            ? [
                [
                  t('inspection.trace.failedPhase'),
                  t(`inspection.execution.step.${failedPhase.type}`, {
                    defaultValue: t('inspection.execution.step.unknown')
                  })
                ] as [string, string]
              ]
            : []),
          [t('inspection.trace.duration'), executionDuration(i18n.language, entry.durationMs)]
        ]}
      />
      {entry.errorCode && (
        <p className="inspection-trace__failure">
          {executionError(t, entry.errorCode)} <code>{entry.errorCode}</code>
        </p>
      )}
      {entry.expected && (
        <section className="inspection-trace__content">
          <h4>{t('inspection.trace.expected')}</h4>
          <p>{entry.expected}</p>
        </section>
      )}
      {(entry.observed || entry.text) && (
        <section className="inspection-trace__content">
          <h4>{t('inspection.execution.observed')}</h4>
          <p>{entry.observed || entry.text}</p>
        </section>
      )}
      <InspectionScreenshot runId={run.id} entry={entry} />
      {entry.action === 'report' && (
        <Button size="small" onClick={openReport}>
          {t('inspection.execution.report')}
        </Button>
      )}
    </>
  );
}

export function TrajectoryTiming({ entry }: { entry: ReportEntry }) {
  const { t, i18n } = useTranslation();
  return (
    <TrajectoryFields
      items={[
        [t('inspection.trace.started'), executionTime(i18n.language, entry.createdAt)],
        [t('inspection.trace.duration'), executionDuration(i18n.language, entry.durationMs)],
        [t('inspection.trace.requests'), entry.modelRequestsUsed],
        [t('inspection.trace.cleanup'), entry.cleanupStatus ? executionState(t, entry.cleanupStatus) : undefined]
      ]}
    />
  );
}
