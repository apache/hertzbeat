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
import { Button, Dropdown } from 'antd';
import { MoreOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { useWorkflowEditor } from '../controller/use-workflow-editor';
import { useWorkflowRuns } from '../controller/use-workflow-queries';
import { executionState, executionTime } from '../model/workflow-presentation';

export function EditorMenu({ editor }: { editor: ReturnType<typeof useWorkflowEditor> }) {
  const { t, i18n } = useTranslation();
  const runs = useWorkflowRuns(editor.historyWorkflowId);
  const disabled = editor.busy || editor.trialUncertain || !editor.name.trim();
  const writes = [
    ['save', 'inspection.save'],
    ['publish', 'inspection.workflow.publish'],
    ['schedule', 'inspection.schedule.apply'],
    ['run', 'inspection.workflow.publishRun']
  ] as const;
  return (
    <Dropdown
      menu={{
        items: [
          ...writes.map(([key, label]) => ({
            key,
            label: t(label),
            disabled,
            ...(key === 'save' ? { className: 'inspection-flow__mobile-only' } : {}),
            onClick: () => void editor.save(key)
          })),
          { type: 'divider' },
          {
            key: 'history',
            label: t('inspection.execution.history'),
            disabled: !runs.data?.length,
            children: runs.data?.slice(0, 10).map(run => ({
              key: run.id,
              label: `${executionTime(i18n.language, run.createdAt)} · ${executionState(t, run.status)}`,
              onClick: () => editor.viewRun(run.id)
            }))
          }
        ]
      }}
      trigger={['click']}
    >
      <Button data-hb-action="toolbar" icon={<MoreOutlined />} aria-label={t('common.actions')} />
    </Dropdown>
  );
}
