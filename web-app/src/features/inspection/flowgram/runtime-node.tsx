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
import { executionState, executionDuration } from '../model/workflow-presentation';
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { InspectionRunContext } from './inspection-run-context';
import { InspectionNodeIcon } from './node-identity';
import type { InspectionNodeKind } from './workflow';
export function RuntimeNode({ id, title, type }: { id: string; title: string; type: InspectionNodeKind }) {
  const run = useContext(InspectionRunContext)!;
  const { t, i18n } = useTranslation();
  const entry = run.nodes.get(id);
  const state = entry?.state ?? 'NOT_RECORDED';
  return (
    <button
      type="button"
      className="inspection-runtime__node"
      data-run-node={id}
      data-state={state}
      onClick={event => {
        event.stopPropagation();
        run.select(id);
      }}
    >
      <span className="inspection-runtime__node-heading">
        <InspectionNodeIcon type={type} />
        <span className="inspection-flow__node-title">
          <span className="inspection-flow__node-kind">{t(`inspection.node.${type}`)}</span>
          <strong>{title}</strong>
        </span>
      </span>
      <span className="inspection-runtime__node-status">
        <span>
          <i data-state={state} />
          {executionState(t, state)}
        </span>
        <small>{executionDuration(i18n.language, entry?.durationMs)}</small>
      </span>
    </button>
  );
}
