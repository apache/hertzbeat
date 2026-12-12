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
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { supportedLocales } from '@/core/i18n/locale';
import { practiceEntryUrl } from '../model/inspection-practice';
import { entryTitle } from '../model/workflow-presentation';
import type { WorkflowRun } from '../model/workflow-contract';
import type { TrajectoryEntry } from '../model/workflow-trajectory-contract';
import { PracticeTour } from '../components/practice-tour';

const practiceTargets = supportedLocales.map(practiceEntryUrl);
const failed = (entry: TrajectoryEntry) => entry.outcome === 'FAILED' || entry.state === 'FAILED';

function practiceReceipt(run: WorkflowRun, entries: TrajectoryEntry[]) {
  if (!run.finishedAt || !/@draft-\d+$/.test(run.workflowRef)) return;
  const root = entries.filter(
    entry =>
      entry.workflowRef === run.workflowRef &&
      entry.executionScopeId === 'root' &&
      entry.executionMode === 'REAL_BROWSER'
  );
  const opened = root.filter(entry => entry.action === 'browserOpen');
  const target = opened[0]?.target;
  if (opened.length !== 1 || !target || !practiceTargets.includes(target)) return;
  const local = root.filter(entry => entry.target === target);
  const failure = local.find(failed);
  if (failure) return failure;
  const checks = local.filter(
    entry => entry.action === 'browserCheck' && entry.steps?.some(step => step.type === 'assertText')
  );
  return checks.length === 1 ? checks[0] : undefined;
}

export function PracticeTrialEvidence({
  run,
  entries,
  selected,
  select
}: {
  run: WorkflowRun;
  entries: TrajectoryEntry[];
  selected: string | undefined;
  select: (id: string) => void;
}) {
  const { t } = useTranslation();
  const entry = practiceReceipt(run, entries);
  if (!entry) return null;
  const message = resultMessage(t, entry);
  if (!message) return null;
  return (
    <div className="inspection-trace__practice-result" data-practice-result>
      <strong role="status">{message}</strong>
      <Button data-practice-action="evidence" size="small" onClick={() => select(entry.nodeRunId)}>
        {t('inspection.practice.resultEvidence')}
      </Button>
      {selected !== entry.nodeRunId && (
        <PracticeTour
          phase={3}
          step="evidence"
          description={t('inspection.practice.evidenceHint')}
          placement="bottom"
        />
      )}
    </div>
  );
}

function resultMessage(t: TFunction, entry: TrajectoryEntry) {
  const assertions = entry.steps?.filter(step => step.type === 'assertText');
  const assertion = assertions?.length === 1 ? assertions[0] : undefined;
  if (failed(entry)) {
    const missing =
      assertion?.status === 'FAILED' && [entry.errorCode, assertion.errorCode].includes('BUSINESS_ASSERTION_FAILURE');
    return missing
      ? t('inspection.practice.resultMissing', { text: assertion.instruction })
      : t('inspection.practice.resultStopped', { step: entryTitle(t, entry) });
  }
  if (entry.outcome === 'PASSED' && assertion?.status === 'PASSED')
    return t('inspection.practice.resultFound', { text: assertion.instruction });
}
