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

import { Button, Space } from 'antd';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { OperationalPage, OperationalPageHeader, OperationalStatePanel } from '@/shared/operational-page';

import type { TopologyPageActions, TopologyPageState } from '../model/topology-page-contract';
import { entityRelationTopologySource, serviceCallSource } from '../model/topology-model';
import type { TopologyPresentation } from '../model/topology-view-model';
import type { TopologyCanvasHandle, TopologyCanvasRuntimeState } from './topology-canvas';
import { TopologyContextBand } from './topology-context-band';
import type { CallEvidence } from './topology-inspector-elements';
import { TopologyInspector } from './topology-detail-rail';
import { TopologyEmptyEvidence } from './topology-empty-evidence';
import { TopologyGraphColumn } from './topology-graph-column';
import { TopologyReadyEvidence } from './topology-ready-evidence';
import { useCompactTopologyInspector } from './use-compact-topology-inspector';
import styles from './topology-page.module.css';

export type TopologyPageViewProps = {
  renderCalls?: CallEvidence | undefined;
  state: Omit<TopologyPageState, 'interaction'>;
  actions: TopologyPageActions;
  interaction: TopologyPageState['interaction'];
  canvasRef?: RefObject<TopologyCanvasHandle | null>;
  runtimeState?: TopologyCanvasRuntimeState;
  onRuntimeStateChange?: (state: TopologyCanvasRuntimeState) => void;
  scale: number;
  onFit: () => void;
  onRefresh: () => void;
  onScaleChange?: (scale: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
};

export function TopologyPageView({
  state,
  actions,
  interaction,
  canvasRef,
  runtimeState = { kind: 'loading' },
  onRuntimeStateChange = () => undefined,
  scale,
  onFit,
  onRefresh,
  onScaleChange = () => undefined,
  renderCalls,
  onZoomIn,
  onZoomOut
}: TopologyPageViewProps) {
  const { t } = useTranslation();
  const evidence = state.evidence;
  return (
    <OperationalPage mode="workspace">
      {evidence.kind === 'ready' ? (
        <TopologyContextBand
          canSaveDashboard={Boolean(state.canSaveDashboard)}
          presentation={evidence.presentation}
          query={state.query}
          selected={interaction.selected}
        />
      ) : (
        <OperationalPageHeader title={t('topology.title')} description={t('topology.context.subtitle')} />
      )}
      <TopologyEvidence
        state={state}
        actions={actions}
        interaction={interaction}
        {...(canvasRef ? { canvasRef } : {})}
        runtimeState={runtimeState}
        onRuntimeStateChange={onRuntimeStateChange}
        scale={scale}
        onFit={onFit}
        onRefresh={onRefresh}
        onScaleChange={onScaleChange}
        onZoomIn={onZoomIn}
        renderCalls={renderCalls}
        onZoomOut={onZoomOut}
      />
    </OperationalPage>
  );
}

function TopologyEvidence(props: TopologyPageViewProps) {
  const { t } = useTranslation();
  const { state } = props;
  if (state.evidence.kind === 'loading') {
    return <OperationalStatePanel kind="loading" title={t('topology.evidence.loading')} />;
  }
  if (state.evidence.kind === 'empty') {
    return (
      <TopologyEmptyEvidence
        {...props}
        showServiceCalls={state.query?.sourceKind !== serviceCallSource}
        scope={state.evidence.scope}
      />
    );
  }
  if (state.evidence.kind !== 'ready') {
    const recoverable = state.evidence.kind === 'unavailable' || state.evidence.kind === 'error';
    return (
      <OperationalStatePanel
        kind={topologyEvidenceKind(state.evidence.kind)}
        title={t(`topology.evidence.${state.evidence.kind}`)}
        action={
          recoverable ? (
            <Space>
              <Button size="small" onClick={props.onRefresh}>
                {t('common.retry')}
              </Button>
              {state.evidence.kind === 'unavailable' && state.query?.sourceKind !== entityRelationTopologySource ? (
                <Button
                  size="small"
                  type="primary"
                  onClick={() => props.actions.changeScope({ sourceKind: entityRelationTopologySource })}
                >
                  {t('topology.evidence.useEntityRelations')}
                </Button>
              ) : null}
            </Space>
          ) : undefined
        }
      />
    );
  }
  return <ReadyTopology {...props} presentation={state.evidence.presentation} />;
}

function topologyEvidenceKind(kind: 'permission' | 'unavailable' | 'contract' | 'error') {
  if (kind === 'permission' || kind === 'unavailable') return kind;
  return 'error';
}

function ReadyTopology({
  state,
  actions,
  interaction,
  canvasRef,
  runtimeState = { kind: 'loading' },
  onRuntimeStateChange = () => undefined,
  scale,
  onFit,
  onRefresh,
  onScaleChange = () => undefined,
  renderCalls,
  onZoomIn,
  onZoomOut,
  presentation
}: TopologyPageViewProps & {
  presentation: TopologyPresentation;
}) {
  const compactInspector = useCompactTopologyInspector();
  const workspaceClass = [styles.workspace, compactInspector ? styles.workspaceCompact : undefined]
    .filter(Boolean)
    .join(' ');
  return (
    <>
      <TopologyReadyEvidence
        refreshFailure={state.refreshFailure}
        presentation={presentation}
        runtimeState={runtimeState}
      />
      <div className={workspaceClass}>
        <TopologyGraphColumn
          state={state}
          actions={actions}
          interaction={interaction}
          {...(canvasRef ? { canvasRef } : {})}
          presentation={presentation}
          scale={scale}
          onFit={onFit}
          onRefresh={onRefresh}
          onRuntimeStateChange={onRuntimeStateChange}
          onScaleChange={onScaleChange}
          onZoomIn={onZoomIn}
          onZoomOut={onZoomOut}
        />
        <TopologyInspector
          renderCalls={renderCalls}
          compact={compactInspector}
          presentation={presentation}
          interaction={interaction}
          query={state.query}
          actions={actions}
          onClose={actions.clearSelection}
        />
      </div>
    </>
  );
}
