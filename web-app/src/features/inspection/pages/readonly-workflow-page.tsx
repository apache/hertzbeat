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
import { Alert, Select, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useWorkflowRuns } from '../controller/use-workflow-queries';
import type { WorkflowDraft } from '../model/workflow-contract';
import { executionState, executionTime } from '../model/workflow-presentation';
import { WorkflowRuntimeCanvas } from './workflow-runtime-canvas';

export function ReadonlyWorkflowPage({ workflow }: { workflow: WorkflowDraft }) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useSearchParams();
  const runs = useWorkflowRuns(workflow.id);
  const runId = search.get('run');
  const select = (id?: string) =>
    setSearch(
      current => {
        const next = new URLSearchParams(current);
        if (id) next.set('run', id);
        else next.delete('run');
        return next;
      },
      { replace: true }
    );
  return (
    <section className="inspection-flow__form" data-inspection-workspace={runId ? true : undefined}>
      <div className="inspection-flow__toolbar">
        <Typography.Text strong>{workflow.name}</Typography.Text>
        <Select
          aria-label={t('inspection.execution.history')}
          placeholder={t('inspection.execution.history')}
          value={runId ?? undefined}
          onChange={select}
          loading={runs.isFetching}
          allowClear
          options={(runs.data ?? []).map(run => ({
            value: run.id,
            label: `${executionTime(i18n.language, run.createdAt)} · ${executionState(t, run.status)}`
          }))}
        />
      </div>
      {runs.isError && <Alert type="error" message={t('inspection.execution.loadFailed')} />}
      {runId ? (
        <WorkflowRuntimeCanvas key={runId} runId={runId} back={() => select()} backLabel={t('common.back')} />
      ) : (
        <Alert type="info" message={t('inspection.workspace.noCanvas')} />
      )}
    </section>
  );
}
