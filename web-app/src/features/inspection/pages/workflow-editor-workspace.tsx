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
import { Alert, Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { LinearWorkflowEditor } from '../components/linear-workflow-editor';
import styles from '../components/linear-workflow-editor.module.css';
import { WorkspaceLayout } from '../components/workspace-layout';
import type { useWorkflowEditor } from '../controller/use-workflow-editor';
import { FlowgramPlanCanvas } from '../flowgram/flowgram-plan-canvas';
import { patchLinearStep, type LinearStep } from '../flowgram/linear-workflow';
import { ResourceNavigationContext } from '../flowgram/resource-navigation-context';
import { mergeWorkflow } from '../flowgram/workflow';
import { WorkflowAuthoringPanel } from './workflow-authoring-panel';

type Editor = ReturnType<typeof useWorkflowEditor>;
export function WorkflowEditorWorkspace({ editor, steps }: { editor: Editor; steps: LinearStep[] | undefined }) {
  const { t } = useTranslation();
  if (editor.canvasOpen) return <AdvancedWorkspace editor={editor} />;
  if (!steps)
    return (
      <section className={styles.surface}>
        <div className={styles.sheet}>
          <Alert
            type="info"
            showIcon
            message={t('inspection.linear.canvasRequired')}
            action={
              <Button onClick={() => editor.openCanvas()}>{t('inspection.recorder.direct.advancedCanvas')}</Button>
            }
          />
        </div>
      </section>
    );
  return (
    <ResourceNavigationContext.Provider value={editor.handoff}>
      <LinearWorkflowEditor
        workflow={editor.workflow}
        steps={steps}
        focusNode={editor.canvasView?.nodeId}
        key={editor.canvasRevision}
        openCanvas={editor.openCanvas}
        update={(step, fields) => editor.setWorkflow(current => patchLinearStep(current, step, fields))}
      />
    </ResourceNavigationContext.Provider>
  );
}

function AdvancedWorkspace({ editor }: { editor: Editor }) {
  const { workflow } = editor;
  return (
    <WorkspaceLayout
      requestOpen={editor.authoring.open}
      openRequest={editor.authoring.show}
      request={
        <WorkflowAuthoringPanel
          authoring={editor.authoring}
          draft={{ name: editor.name, canvas: workflow }}
          configure={() => editor.handoff.openModels(editor.authoring.scope || workflow.nodes[0]?.id || '')}
        />
      }
    >
      <div className="inspection-flow__workspace" data-inspection-canvas="true">
        <FlowgramPlanCanvas
          key={editor.canvasRevision}
          workflow={workflow}
          onChange={value => {
            if (editor.snapshotRef.current) editor.setWorkflow(current => mergeWorkflow(value, current));
          }}
          snapshotRef={editor.snapshotRef}
          resourceNavigation={editor.handoff}
          viewportRef={editor.viewportRef}
          {...(editor.canvasView ? { restoreView: editor.canvasView } : {})}
        />
      </div>
    </WorkspaceLayout>
  );
}
