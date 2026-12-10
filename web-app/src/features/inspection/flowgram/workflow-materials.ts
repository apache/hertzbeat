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

import type { BrowserOperation } from '../model/browser-actions';

export type PlanOperation = BrowserOperation;
export type PlanGroup = { id: string; name: string; operations: PlanOperation[] };
export type PlanVariable = {
  name: string;
  text: string;
  valueType?: 'TEXT' | 'NUMBER' | 'BOOLEAN';
  sharedRef?: string;
};
type PublicLiteral = string | number | boolean;
export type MaterialWorkflow = WorkflowJSON & {
  variables?: Record<string, PublicLiteral>;
  sharedVariables?: Record<string, string>;
  reusableGroups: PlanGroup[];
};

export class PlanAuthoringError extends Error {
  constructor(readonly code: 'INVALID_PLAN_VARIABLES' | 'INVALID_GROUP_SIZE' | 'MISSING_REUSABLE_GROUP') {
    super(code);
  }
}

export function variableNameValid(name: string): boolean {
  return (
    /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(name) &&
    !/password|username|secret|token|apikey|credential|cookie|authorization|storagestate/i.test(name)
  );
}

export function variableRows(data: Record<string, unknown>): PlanVariable[] {
  return Array.isArray(data.editorVariables) ? (data.editorVariables as PlanVariable[]) : [];
}

export function groupRows(data: Record<string, unknown>): PlanGroup[] {
  return Array.isArray(data.editorGroups) ? (data.editorGroups as PlanGroup[]) : [];
}

/** Editor helpers live in the session form so FlowGram owns undo/redo, but never cross the API boundary. */
export function hydrateMaterials(workflow: MaterialWorkflow): void {
  const start = workflow.nodes.find(node => ['start', 'login', 'openPage'].includes(String(node.type)));
  if (!start?.data) return;
  const data = start.data as Record<string, unknown>;
  data.editorVariables = Object.entries(workflow.variables ?? {}).map(([name, value]) => ({
    name,
    text: String(value),
    valueType: typeof value === 'number' ? 'NUMBER' : typeof value === 'boolean' ? 'BOOLEAN' : 'TEXT',
    ...(workflow.sharedVariables?.[name] ? { sharedRef: workflow.sharedVariables[name] } : {})
  }));
  data.editorGroups = workflow.reusableGroups ?? [];
}

export function serializeWorkflow(workflow: WorkflowJSON): MaterialWorkflow {
  const value = structuredClone(workflow) as MaterialWorkflow;
  const start = value.nodes.find(node => ['start', 'login', 'openPage'].includes(String(node.type)));
  const data = (start?.data as Record<string, unknown> | undefined) ?? {};
  if (Array.isArray(data.editorVariables)) {
    const rows = variableRows(data);
    value.variables = serializeVariables(rows);
    const refs = rows.filter(row => row.sharedRef);
    if (refs.some(row => !/^var:[a-f0-9-]{36}@[1-9][0-9]{0,6}$/.test(row.sharedRef!)))
      throw new PlanAuthoringError('INVALID_PLAN_VARIABLES');
    value.sharedVariables = Object.fromEntries(refs.map(row => [row.name, row.sharedRef!]));
  }
  if (Array.isArray(data.editorGroups)) value.reusableGroups = groupRows(data);
  value.reusableGroups ??= [];
  if (value.reusableGroups.length > 12) throw new PlanAuthoringError('INVALID_GROUP_SIZE');
  const groups = new Map(value.reusableGroups.map(group => [group.id, group]));
  for (const node of value.nodes) {
    const fields = (node.data as Record<string, unknown> | undefined) ?? {};
    if (fields.resolvedGroupRef) {
      if (!groups.has(String(fields.groupRef))) throw new PlanAuthoringError('MISSING_REUSABLE_GROUP');
      delete fields.operations;
    }
    delete fields.editorVariables;
    delete fields.editorGroups;
    delete fields.resolvedGroupRef;
  }
  return value;
}

function serializeVariables(rows: PlanVariable[]): Record<string, PublicLiteral> {
  const names = new Set<string>();
  if (rows.length > 16) throw new PlanAuthoringError('INVALID_PLAN_VARIABLES');
  for (const row of rows) {
    if (!variableNameValid(row.name) || names.has(row.name) || typeof row.text !== 'string' || row.text.length > 500) {
      throw new PlanAuthoringError('INVALID_PLAN_VARIABLES');
    }
    names.add(row.name);
  }
  return Object.fromEntries(rows.map(row => [row.name, typedLiteral(row)]));
}
function typedLiteral(row: PlanVariable): PublicLiteral {
  if (!row.valueType || row.valueType === 'TEXT') return row.text;
  if (row.valueType === 'BOOLEAN' && ['true', 'false'].includes(row.text)) return row.text === 'true';
  const number = Number(row.text);
  if (row.valueType === 'NUMBER' && row.text.trim() && Number.isFinite(number) && Math.abs(number) <= 1e12)
    return number;
  throw new PlanAuthoringError('INVALID_PLAN_VARIABLES');
}
