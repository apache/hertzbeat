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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';

/** Ignore renderer dimensions/ports and connection ordering; retain authored positions, fields and connections. */
export function workflowDraftSignature(name: string, workflow: WorkflowJSON) {
  const value = {
    ...workflow,
    edges: [...workflow.edges].sort((left, right) => edgeOrder(left).localeCompare(edgeOrder(right))),
    nodes: workflow.nodes.map(node => ({
      id: node.id,
      type: node.type,
      data: node.data as unknown,
      position: node.meta?.position
    }))
  };
  return JSON.stringify({ name, workflow: value }, (_, item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
  });
}

function edgeOrder(edge: WorkflowJSON['edges'][number]) {
  return JSON.stringify([edge.sourceNodeID, edge.sourcePortID ?? '', edge.targetNodeID, edge.targetPortID ?? '']);
}
