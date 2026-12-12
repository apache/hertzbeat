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

/** Topological layers preserve execution direction; layout never rewrites edges or node data. */
export function layoutAuthoringGraph(canvas: WorkflowJSON) {
  const depth = new Map<string, number>();
  const pending = [...canvas.nodes];
  while (pending.length) {
    const index = pending.findIndex(node =>
      canvas.edges.filter(edge => edge.targetNodeID === node.id).every(edge => depth.has(edge.sourceNodeID))
    );
    if (index < 0) throw new Error('WORKFLOW_GRAPH_CYCLE');
    const node = pending.splice(index, 1)[0]!;
    const parents = canvas.edges.filter(edge => edge.targetNodeID === node.id);
    depth.set(node.id, Math.max(0, ...parents.map(edge => depth.get(edge.sourceNodeID)! + 1)));
  }
  const rows = new Map<number, number>();
  for (const node of canvas.nodes) {
    const column = depth.get(node.id)!;
    const row = rows.get(column) ?? 0;
    node.meta = { ...node.meta, position: { x: 80 + column * 400, y: 80 + row * 500 } };
    rows.set(column, row + 1);
  }
}
