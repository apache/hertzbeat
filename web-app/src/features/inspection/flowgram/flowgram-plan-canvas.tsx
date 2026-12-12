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

import {
  FreeLayoutEditor,
  WorkflowNodeRenderer,
  useCurrentEntity,
  useNodeRender,
  useWatchFormValues,
  TransformData,
  type FreeLayoutPluginContext,
  type WorkflowJSON,
  type WorkflowNodeRegistry
} from '@flowgram.ai/free-layout-editor';
import { ConfigProvider } from 'antd';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { createRoot, type Root } from 'react-dom/client';
import { useQueryClient } from '@tanstack/react-query';

import { InspectionCanvasProviders } from './inspection-canvas-providers';
import 'reflect-metadata';
import '@flowgram.ai/free-layout-editor/index.css';
import './flowgram-editor.css';
import './inspection-workspace.css';

import { type InspectionNodeKind } from './workflow';
import { InspectionCanvasTools } from './inspection-canvas-tools';
import { InspectionRunContext, type CanvasExecution } from './inspection-run-context';

import { ResourceNavigationContext, type ResourceNavigation } from './resource-navigation-context';
import type { EditorContent, EditorViewport } from '../model/editor-checkpoint';
import { nodeTitle } from '../model/workflow-presentation';
import { RuntimeNode } from './runtime-node';
import { InspectionNodeContent } from './inspection-node-content';
import { InspectionNodeContext } from './node-properties-context';
import { NodePropertiesLayout } from './node-properties-panel';

const nodeKinds: InspectionNodeKind[] = [
  'login',
  'start',
  'openPage',
  'signIn',
  'pageReady',
  'stepGroup',
  'naturalCheck',
  'condition',
  'report',
  'childFlow',
  'forEach',
  'language',
  'save',
  'mail',
  'readCheck'
];

type CanvasProps = {
  workflow: WorkflowJSON;
  onChange: (value: WorkflowJSON) => void;
  snapshotRef: MutableRefObject<(() => WorkflowJSON) | undefined>;
  execution?: CanvasExecution;
  resourceNavigation?: ResourceNavigation;
  viewportRef?: MutableRefObject<(() => EditorViewport) | undefined>;
  restoreView?: EditorContent;
};
export function FlowgramPlanCanvas(props: CanvasProps) {
  const { workflow, onChange, snapshotRef, execution, resourceNavigation, viewportRef, restoreView } = props;
  const queryClient = useQueryClient();
  const hasResourceNavigation = Boolean(resourceNavigation);
  const antConfig = useContext(ConfigProvider.ConfigContext);
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<Root | undefined>(undefined);
  const pendingUnmount = useRef(false);
  const latest = useRef({ workflow, onChange, resourceNavigation });
  useLayoutEffect(() => {
    latest.current = { workflow, onChange, resourceNavigation };
  }, [workflow, onChange, resourceNavigation]);

  useEffect(() => {
    if (!host.current) return;
    pendingUnmount.current = false;
    const isolatedRoot = root.current ?? createRoot(host.current);
    root.current = isolatedRoot;
    const render = () =>
      isolatedRoot.render(
        <InspectionCanvasProviders config={antConfig} client={queryClient}>
          <FlowgramPlanCanvasRoot
            {...(execution ? { execution } : {})}
            {...(hasResourceNavigation
              ? {
                  resourceNavigation: {
                    openCredentials: id => latest.current.resourceNavigation?.openCredentials(id),
                    openModels: id => latest.current.resourceNavigation?.openModels?.(id),
                    openSessions: id => latest.current.resourceNavigation?.openSessions?.(id)
                  }
                }
              : {})}
            {...(viewportRef ? { viewportRef } : {})}
            {...(restoreView ? { restoreView } : {})}
            workflow={latest.current.workflow}
            snapshotRef={snapshotRef}
            onChange={value => latest.current.onChange(value)}
          />
        </InspectionCanvasProviders>
      );
    render();
    return () => {
      pendingUnmount.current = true;
      queueMicrotask(() => {
        if (!pendingUnmount.current || root.current !== isolatedRoot) return;
        isolatedRoot.unmount();
        root.current = undefined;
      });
    };
  }, [queryClient, snapshotRef, antConfig, execution, viewportRef, restoreView, hasResourceNavigation]);

  return <div ref={host} className="inspection-flow__editor" />;
}

function FlowgramPlanCanvasRoot({
  workflow,
  onChange,
  snapshotRef,
  execution,
  resourceNavigation,
  viewportRef,
  restoreView
}: CanvasProps) {
  const activeDocument = useRef<unknown>(undefined);
  const nodeRegistries = useInspectionNodeRegistries();

  return (
    <ResourceNavigationContext.Provider value={resourceNavigation}>
      <InspectionRunContext.Provider value={execution}>
        <NodePropertiesLayout readonly={Boolean(execution)}>
          <FreeLayoutEditor
            readonly={Boolean(execution)}
            initialData={workflow}
            background
            nodeEngine={{ enable: true }}
            history={{ enable: true }}
            playground={{ preventGlobalGesture: true }}
            nodeRegistries={nodeRegistries}
            materials={{ renderDefaultNode: InspectionNode, renderNodes: { 'inspection-plan-node': InspectionNode } }}
            onAllLayersRendered={context => {
              if (restoreView?.viewport) context.playground.config.updateConfig(restoreView.viewport);
              else void revealInitialCanvas(context, workflow, activeDocument);
              const node = restoreView ? context.document.getNode(restoreView.nodeId) : undefined;
              if (node) context.selection.selection = [node];
            }}
            onInit={context => {
              activeDocument.current = context.document;
              snapshotRef.current = () => context.document.toJSON();
              if (viewportRef)
                viewportRef.current = () => ({
                  zoom: context.playground.config.zoom,
                  ...context.playground.config.scrollData
                });
            }}
            onDispose={() => {
              activeDocument.current = undefined;
              snapshotRef.current = undefined;
              if (viewportRef) viewportRef.current = undefined;
            }}
            onContentChange={context =>
              queueMicrotask(() => {
                if (activeDocument.current === context.document) onChange(context.document.toJSON());
              })
            }
          >
            <InspectionCanvasTools readonly={Boolean(execution)} />
          </FreeLayoutEditor>
        </NodePropertiesLayout>
      </InspectionRunContext.Provider>
    </ResourceNavigationContext.Provider>
  );
}

function InspectionNode() {
  const node = useCurrentEntity();
  const nodeRender = useNodeRender();
  const execution = useContext(InspectionRunContext);
  const data = useWatchFormValues<Record<string, unknown>>(node);
  const { t } = useTranslation();
  return (
    <InspectionNodeContext.Provider value={nodeRender}>
      <WorkflowNodeRenderer
        node={node}
        className={`inspection-flow__node inspection-flow__node--${String(node.flowNodeType)}`}
      >
        {execution ? (
          <RuntimeNode
            id={node.id}
            type={String(node.flowNodeType) as InspectionNodeKind}
            title={nodeTitle(t, node.id, String(node.flowNodeType), data ?? {})}
          />
        ) : (
          nodeRender.form?.render()
        )}
      </WorkflowNodeRenderer>
    </InspectionNodeContext.Provider>
  );
}

function useInspectionNodeRegistries() {
  return useMemo<WorkflowNodeRegistry[]>(
    () =>
      nodeKinds.map(kind => ({
        type: kind,
        formMeta: { render: () => <InspectionNodeContent /> },
        meta: {
          isStart: ['start', 'login', 'openPage'].includes(kind),
          defaultExpanded: true,
          expandable: kind !== 'condition' && kind !== 'report',
          isNodeEnd: false,
          renderKey: 'inspection-plan-node',
          useDynamicPort: kind === 'condition',
          defaultPorts: ['start', 'login', 'openPage'].includes(kind)
            ? [{ type: 'output' as const, portID: 'next' }]
            : [
                { type: 'input' as const, portID: 'in' },
                ...(kind === 'condition' ? [] : [{ type: 'output' as const, portID: 'next' }])
              ]
        }
      })),
    []
  );
}

async function revealInitialCanvas(
  context: FreeLayoutPluginContext,
  workflow: WorkflowJSON,
  activeDocument: MutableRefObject<unknown>
) {
  await context.document.fitView(false);
  if (context.playground.config.zoom >= 0.75 || activeDocument.current !== context.document) return;
  const first = context.document.getNode(workflow.nodes[0]?.id ?? '');
  if (first) {
    const width = context.playground.config.getViewport(false).width;
    const nodeWidth = first.getData(TransformData).bounds.width;
    const leftOffset = Math.max(0, (width - nodeWidth * 0.75) / 2 - 40) / 0.75;
    await context.playground.config.scrollToView({
      entities: [first],
      zoom: 0.75,
      easing: false,
      scrollToCenter: true,
      scrollDelta: { x: leftOffset, y: 0 }
    });
  }
}
