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

import { browserReplayParameters } from '../model/recording-replay-support';
import { browserPhaseDefinition } from './browser-phase-definition';
import { validateBrowserPhaseOrder } from './browser-phase-order';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { serializeWorkflow, type MaterialWorkflow } from './workflow-materials';
import { compileChildBindings } from '../model/child-input-bindings';
import { MAX_BROWSER_STEPS } from '../model/browser-step-budget';
import { recordedStepSchema } from '../api/browser-action-schema';
import type { BrowserOperation } from '../model/browser-actions';
import { compileBrowserAssertion, visualExtraction } from '../model/browser-assertion';
import { groupOperations, isModelOperation, precedingActionGroups } from './browser-check-groups';

type Data = Record<string, unknown>;
type CanvasNode = WorkflowJSON['nodes'][number];
type GraphNode = { id: string; data: Data };
type GraphEdge = { source: string; target: string; sourceHandle?: string };
const schema = (properties: Record<string, { type: string }>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
});
const visualSchema = schema({
  passed: { type: 'boolean' },
  artifactRef: { type: 'string' },
  durationMs: { type: 'integer' }
});
const artifactSchema = schema({ artifactRef: { type: 'string' } });
const fields = (node: CanvasNode) => (node.data ?? {}) as Data;
const text = (value: unknown) => (typeof value === 'string' ? value : '');

function validatedSemanticStep(step: Omit<BrowserOperation, 'kind'> & { type: BrowserOperation['kind'] }) {
  if (!step.locator && step.type !== 'navigate') {
    const allowed = step.type === 'input' ? ['type', 'target', 'value'] : ['type', 'target'];
    if (
      !isModelOperation(step.type, step.locator) ||
      Object.entries(step).some(([key, value]) => value !== undefined && !allowed.includes(key))
    )
      throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    return false;
  }
  if (!recordedStepSchema.safeParse(step).success) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  return true;
}

class GraphContext {
  readonly editor: MaterialWorkflow;
  readonly start: CanvasNode;
  readonly byId: Map<string, CanvasNode>;
  constructor(
    canvas: WorkflowJSON,
    readonly recordingDestination?: string
  ) {
    this.editor = serializeWorkflow(canvas);
    if (this.editor.nodes.some(node => node.type === 'login')) throw new Error('LEGACY_WORKFLOW_REBUILD_REQUIRED');
    const starts = this.editor.nodes.filter(node => ['start', 'openPage'].includes(String(node.type)));
    if (starts.length !== 1 || !starts[0]) throw new Error('INVALID_START_NODE');
    this.start = starts[0];
    if (
      this.start.type === 'start' &&
      this.editor.nodes.some(node => ['signIn', 'pageReady', 'naturalCheck', 'stepGroup'].includes(String(node.type)))
    )
      throw new Error('LEGACY_WORKFLOW_REBUILD_REQUIRED');
    this.byId = new Map(this.editor.nodes.map(node => [node.id, node]));
  }
  publicInputs() {
    return Object.fromEntries(Object.keys(this.editor.variables ?? {}).map(name => [name, ['start', name]]));
  }
  assertion(node: CanvasNode) {
    const data = fields(node);
    if (
      this.recordingDestination &&
      this.recordingDestination === node.id &&
      data.assertionMode === 'assertText' &&
      data.assertText === ''
    )
      return { type: 'assertText', target: '' };
    return compileBrowserAssertion(data);
  }
  incoming(id: string) {
    return this.editor.edges.filter(edge => edge.targetNodeID === id);
  }
  outgoing(id: string) {
    return this.editor.edges.filter(edge => edge.sourceNodeID === id);
  }
  mapId(id: string) {
    return id === this.start.id && this.start.type === 'start' ? 'start' : id;
  }
  source(id: string, seen = new Set<string>()): string {
    if (seen.has(id)) throw new Error('WORKFLOW_GRAPH_CYCLE');
    seen.add(id);
    if (this.byId.get(id)?.type !== 'stepGroup' || this.independent(id)) return this.mapId(id);
    const edges = this.incoming(id);
    if (edges.length !== 1) throw new Error('UNCONNECTED_BROWSER_ACTIONS');
    return this.source(edges[0]!.sourceNodeID, seen);
  }
  operations(id: string) {
    return groupOperations(this.byId.get(id)!, this.editor.reusableGroups).map(operation => {
      if (!operation || typeof operation !== 'object' || Object.hasOwn(operation, 'type'))
        throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
      const { kind, ...fields } = operation;
      return { type: kind, ...fields };
    });
  }
  independent(id: string) {
    if (this.byId.get(id)?.type !== 'stepGroup') return false;
    // A mixed legacy chain must retain its existing explicit model-backed execution.
    const pending = [id];
    const visited = new Set<string>();
    let semantic = true;
    while (pending.length) {
      const current = pending.pop()!;
      if (visited.has(current) || this.byId.get(current)?.type !== 'stepGroup') continue;
      visited.add(current);
      const steps = this.operations(current);
      const recorded = steps.map(validatedSemanticStep);
      semantic &&= recorded.length > 0 && recorded.every(Boolean);
      pending.push(
        ...this.incoming(current).map(edge => edge.sourceNodeID),
        ...this.outgoing(current).map(edge => edge.targetNodeID)
      );
    }
    return semantic;
  }

  groups(id: string): Array<Omit<BrowserOperation, 'kind'> & { type: BrowserOperation['kind'] }> {
    const groups = precedingActionGroups(this.editor, id);
    const previous = groups.at(-1);
    if (!previous || this.independent(previous.id)) return [];
    return groups.flatMap(group => this.operations(group.id));
  }
  ancestor(id: string, types: string[], seen = new Set<string>()): string | undefined {
    if (seen.has(id)) return undefined;
    seen.add(id);
    for (const edge of this.incoming(id)) {
      const previous = this.byId.get(edge.sourceNodeID);
      if (previous && types.includes(String(previous.type))) return previous.id;
      const earlier = this.ancestor(edge.sourceNodeID, types, seen);
      if (earlier) return earlier;
    }
    return undefined;
  }
  passed(node: CanvasNode) {
    const from =
      text(fields(node).sourceNode) ||
      this.ancestor(node.id, ['naturalCheck', 'childFlow', 'forEach', 'readCheck', 'stepGroup']);
    return from ? [from, 'passed'] : ['start', '_passed'];
  }
  extracted(node: CanvasNode) {
    const id = this.ancestor(node.id, ['naturalCheck']);
    const source = id ? this.byId.get(id) : undefined;
    return source && visualExtraction(fields(source)) ? { extractedText: [id, 'text'] } : {};
  }
  report(node: CanvasNode) {
    const from = this.ancestor(node.id, ['report', 'save']);
    if (!from) throw new Error('REPORT_INPUT_REQUIRED');
    return [from, 'artifactRef'];
  }
}
function validateGroups(context: GraphContext) {
  for (const group of context.editor.nodes.filter(node => node.type === 'stepGroup')) {
    if (context.incoming(group.id).length !== 1) throw new Error('UNCONNECTED_BROWSER_ACTIONS');
    if (context.independent(group.id)) continue;
    let cursor = group.id;
    const visited = new Set<string>();
    while (context.byId.get(cursor)?.type === 'stepGroup' && !context.independent(cursor)) {
      if (visited.has(cursor)) throw new Error('WORKFLOW_GRAPH_CYCLE');
      visited.add(cursor);
      const next = context.outgoing(cursor);
      if (next.length !== 1) throw new Error('UNCONNECTED_BROWSER_ACTIONS');
      cursor = next[0]!.targetNodeID;
    }
    if (context.byId.get(cursor)?.type !== 'naturalCheck' || context.incoming(cursor).length !== 1)
      throw new Error('UNCONNECTED_BROWSER_ACTIONS');
  }
}
function browserCheck(context: GraphContext, node: CanvasNode): Data {
  const data = fields(node);
  const session = fields(context.start);
  const assertion = context.assertion(node);
  const operations = context.groups(node.id);
  const extraction = visualExtraction(data);
  const steps = [...operations, assertion, ...(extraction ? [{ type: 'extract', target: extraction }] : [])];
  if (steps.length > MAX_BROWSER_STEPS) throw new Error('BROWSER_STEP_LIMIT');
  const modelActions = operations.some(step => isModelOperation(step.type, step.locator));
  const profile = text(data.modelProfile);
  // Legacy visual drafts can be saved or imported before a profile is selected.
  if (assertion.type !== 'assert' && modelActions && !profile.trim()) throw new Error('MODEL_PROFILE_REQUIRED');
  return {
    type: 'hb.action',
    action: 'browserCheck',
    ...(assertion.type === 'assert' || modelActions ? { capability: 'VISION', modelProfile: profile } : {}),
    parameters: {
      url: text(session.targetUrl),
      ...browserReplayParameters(session.replayProfile),
      timeoutMs: Number(data.timeoutMs) || Number(session.timeoutMs) || 30000,
      steps
    },
    inputs: context.publicInputs(),
    outputSchema: extraction ? schema({ ...visualSchema.properties, text: { type: 'string' } }) : visualSchema
  };
}
const builders: Record<string, (context: GraphContext, node: CanvasNode) => Data> = {
  start: () => ({ type: 'start', variables: [] }),
  openPage: (context, node) => browserPhaseDefinition(context.editor, node),
  signIn: (context, node) => browserPhaseDefinition(context.editor, node),
  pageReady: (context, node) => browserPhaseDefinition(context.editor, node),
  naturalCheck: browserCheck,
  stepGroup: (context, node) => {
    const steps = context.operations(node.id);
    if (steps.length > MAX_BROWSER_STEPS) throw new Error('BROWSER_STEP_LIMIT');
    return {
      type: 'hb.action',
      action: 'browserCheck',
      parameters: {
        url: text(fields(context.start).targetUrl),
        ...browserReplayParameters(fields(context.start).replayProfile),
        timeoutMs: Number(fields(node).timeoutMs) || Number(fields(context.start).timeoutMs) || 30000,
        steps
      },
      inputs: context.publicInputs(),
      outputSchema: visualSchema
    };
  },
  readCheck: (_, node) => ({
    type: 'hb.action',
    action: 'readCheck',
    parameters: {
      monitorId: text(fields(node).monitorId),
      metrics: text(fields(node).metrics),
      field: text(fields(node).field),
      operator: text(fields(node).operator) || 'le',
      expected: text(fields(node).expected),
      maxAgeMs: Number(fields(node).maxAgeMs) || 60000
    },
    inputs: {},
    outputSchema: schema({
      passed: { type: 'boolean' },
      state: { type: 'string' },
      value: { type: 'string' },
      sampledAt: { type: 'integer' },
      queriedAt: { type: 'integer' },
      source: { type: 'string' }
    })
  }),
  language: (context, node) => ({
    type: 'hb.action',
    action: 'language',
    capability: 'LANGUAGE',
    modelProfile: text(fields(node).modelProfile),
    parameters: { prompt: text(fields(node).prompt) },
    inputs: { ...context.publicInputs(), passed: context.passed(node), ...context.extracted(node) },
    outputSchema: schema({ text: { type: 'string' } })
  }),
  forEach: (context, node) => {
    const data = fields(node);
    const variable = text(data.itemsVariable);
    const itemInput = text(data.itemInput);
    const concurrency = Number(data.concurrency) || 1;
    if (
      !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(itemInput) ||
      !(variable in (context.editor.variables ?? {})) ||
      !Number.isInteger(concurrency) ||
      concurrency < 1 ||
      concurrency > 4
    )
      throw new Error('INVALID_BATCH_CONFIGURATION');
    return {
      type: 'hb.foreach',
      workflowRef: text(data.workflowRef),
      itemsSelector: ['start', variable],
      itemInput,
      concurrency,
      inputs: {
        _passed: ['start', '_passed'],
        _artifactRef: ['start', '_artifactRef'],
        ...compileChildBindings(data.inputBindings)
      }
    };
  },
  childFlow: (_, node) => ({
    type: 'hb.call',
    workflowRef: text(fields(node).workflowRef),
    inputs: {
      _passed: ['start', '_passed'],
      _artifactRef: ['start', '_artifactRef'],
      ...compileChildBindings(fields(node).inputBindings)
    }
  }),
  condition: (context, node) => ({
    type: 'if-else',
    cases: [
      {
        case_id: 'pass',
        logical_operator: 'and',
        conditions: [{ variable_selector: context.passed(node), comparison_operator: 'is', value: true }]
      }
    ]
  }),
  report: (context, node) => ({
    type: 'hb.action',
    action: 'report',
    parameters: { format: 'html' },
    inputs: {
      passed: context.passed(node),
      ...(context.ancestor(node.id, ['forEach'])
        ? { batchResults: [context.ancestor(node.id, ['forEach'])!, 'results'] }
        : {})
    },
    outputSchema: artifactSchema
  }),
  save: (context, node) => ({
    type: 'hb.action',
    action: 'save',
    parameters: {},
    inputs: { artifactRef: context.report(node) },
    outputSchema: schema({ artifactRef: { type: 'string' }, saved: { type: 'boolean' } })
  }),
  mail: (context, node) => ({
    type: 'hb.action',
    action: 'mail',
    parameters: {
      delivery: fields(node).delivery === 'notification' ? 'notification' : 'test',
      receiverId: Number(fields(node).receiverId) || 0
    },
    inputs: { artifactRef: context.report(node) },
    outputSchema: schema({ receiptRef: { type: 'string' }, delivery: { type: 'string' } })
  })
};
function compiledEdges(context: GraphContext, node: CanvasNode): GraphEdge[] {
  return context.incoming(node.id).map(edge => ({
    source: context.source(edge.sourceNodeID),
    target: context.mapId(node.id),
    ...(context.byId.get(edge.sourceNodeID)?.type === 'condition'
      ? { sourceHandle: edge.sourcePortID === 'pass' ? 'pass' : 'false' }
      : {})
  }));
}
function endNode(context: GraphContext, node: CanvasNode): GraphNode {
  const type = String(node.type);
  const artifact = ['report', 'save'].includes(type) ? node.id : context.ancestor(node.id, ['report', 'save']);
  return {
    id: `end-${node.id}`,
    data: {
      type: 'end',
      outputs: [
        {
          variable: 'passed',
          value_selector: ['naturalCheck', 'childFlow', 'forEach', 'readCheck', 'stepGroup'].includes(type)
            ? [node.id, 'passed']
            : context.passed(node)
        },
        { variable: 'artifactRef', value_selector: artifact ? [artifact, 'artifactRef'] : ['start', '_artifactRef'] }
      ]
    }
  };
}
/** Recorded groups execute without a model; legacy natural-language groups stay with their visual check. */
export function compileGraphDefinition(canvas: WorkflowJSON) {
  return buildGraphDefinition(new GraphContext(canvas));
}

/** Import validates the graph before the operator has filled in the destination's expected text. */
export function validateRecordingImportGraph(canvas: WorkflowJSON, destination: string): void {
  buildGraphDefinition(new GraphContext(canvas, destination));
}

function buildGraphDefinition(context: GraphContext) {
  validateGroups(context);
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  if (context.start.type === 'openPage') {
    nodes.push({ id: 'start', data: { type: 'start', variables: [] } });
    edges.push({ source: 'start', target: context.start.id });
  }
  for (const node of context.editor.nodes.filter(node => node.type !== 'stepGroup' || context.independent(node.id))) {
    const build = builders[String(node.type)];
    if (!build) throw new Error('NODE_NOT_ALLOWED');
    nodes.push({ id: context.mapId(node.id), data: build(context, node) });
    edges.push(...compiledEdges(context, node));
    if (!context.outgoing(node.id).length) {
      const end = endNode(context, node);
      nodes.push(end);
      if (context.start.type === 'openPage') {
        const close = `close-${node.id}`;
        nodes.push({
          id: close,
          data: { type: 'hb.action', action: 'browserClose', parameters: {}, inputs: {}, outputSchema: schema({}) }
        });
        edges.push({ source: context.mapId(node.id), target: close }, { source: close, target: end.id });
      } else edges.push({ source: context.mapId(node.id), target: end.id });
    }
  }
  const reachable = new Set(['start']);
  for (let size = -1; size !== reachable.size;) {
    size = reachable.size;
    for (const edge of edges) if (reachable.has(edge.source)) reachable.add(edge.target);
  }
  if (nodes.some(node => !reachable.has(node.id))) throw new Error('UNCONNECTED_BROWSER_ACTIONS');
  validateBrowserPhaseOrder(nodes, edges);
  const defaultInputs = { ...(context.editor.variables ?? {}), _passed: true, _artifactRef: '' };
  const inputSchema = schema(
    Object.fromEntries(
      Object.entries(defaultInputs).map(([key, value]) => [
        key,
        { type: typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'string' }
      ])
    )
  );
  return {
    inputSchema,
    outputSchema: schema({ passed: { type: 'boolean' }, artifactRef: { type: 'string' } }),
    graph: { nodes, edges, editorWorkflow: context.editor, defaultInputs }
  };
}
export function readGraphEditor(definitionJson: string): MaterialWorkflow {
  try {
    const canvas = (JSON.parse(definitionJson) as ReturnType<typeof compileGraphDefinition>)?.graph?.editorWorkflow;
    if (canvas && Array.isArray(canvas.nodes) && Array.isArray(canvas.edges)) return canvas;
  } catch {
    // Execution-only API workflows have no editable canvas; never fabricate one.
  }
  throw new Error('EDITOR_WORKFLOW_UNAVAILABLE');
}

export function hasGraphEditor(definitionJson: string): boolean {
  try {
    readGraphEditor(definitionJson);
    return true;
  } catch {
    return false;
  }
}
