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
import { useRef, useState } from 'react';
import './workflow-version-preview.css';
import { Alert, Modal, Spin } from 'antd';
import { useTranslation } from 'react-i18next';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { FlowgramPlanCanvas } from '../flowgram/flowgram-plan-canvas';
import type { CanvasExecution } from '../flowgram/inspection-run-context';
const readonly: CanvasExecution = { nodes: new Map(), select: () => undefined };
export function PublishedVersionPreview({
  reference,
  query,
  canvas,
  close
}: {
  reference: string;
  query: { isPending: boolean; isError: boolean };
  canvas: WorkflowJSON | undefined;
  close: () => void;
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const snapshotRef = useRef<(() => WorkflowJSON) | undefined>(undefined);
  return (
    <Modal
      open
      title={t('inspection.maintenance.viewVersion')}
      width="90vw"
      footer={null}
      onCancel={close}
      afterOpenChange={setShown}
    >
      <p>{reference}</p>
      {query.isPending || !shown ? (
        <Spin />
      ) : query.isError || !canvas ? (
        <Alert type="error" message={t('inspection.execution.snapshotUnavailable')} />
      ) : (
        <div className="inspection-flow__workspace inspection-version-preview">
          <FlowgramPlanCanvas
            key={reference}
            workflow={canvas}
            snapshotRef={snapshotRef}
            onChange={() => undefined}
            execution={readonly}
          />
        </div>
      )}
    </Modal>
  );
}
