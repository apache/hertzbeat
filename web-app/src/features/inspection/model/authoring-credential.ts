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
import { credentialBindingFor, credentialBindingValid, type Credential } from '@/features/credentials';
import { applyAuthoringProposal, type AuthoringDraft, type AuthoringProposal } from './authoring';

/** Intent names are public; only this local resolver can turn them into authorized references. */
export function bindAuthoringCredential(
  base: AuthoringDraft,
  proposal: AuthoringProposal,
  instruction: string,
  items: Credential[]
): AuthoringProposal {
  const result = structuredClone(proposal);
  const candidate = applyAuthoringProposal(base, base, proposal, '').after;
  const logins = candidate.canvas.nodes.filter(node => node.type === 'signIn');
  const opens = candidate.canvas.nodes.filter(node => node.type === 'openPage');
  // One authenticated browser scope is supported. Never broadcast credentials across scopes.
  if (logins.length > 1 || opens.length !== 1) throw new Error('inspection.authoring.credentialRequired');
  const target = (opens[0]?.data as Record<string, unknown> | undefined)?.targetUrl;
  const selected = new Set<string>();
  for (const selection of proposal.credentialSelections ?? []) {
    const node = logins.find(item => item.id === selection.nodeTarget);
    if (!node || selected.has(node.id) || selection.selectionAction === 'clarify') required();
    selected.add(node.id);
    resolveSelection(result, node.id, selection, instruction, items, typeof target === 'string' ? target : '');
  }
  validateUnchanged(logins, selected, items, typeof target === 'string' ? target : '');
  return result;
}
function resolveSelection(
  proposal: AuthoringProposal,
  id: string,
  selection: NonNullable<AuthoringProposal['credentialSelections']>[number],
  instruction: string,
  items: Credential[],
  target: string
) {
  if (selection.selectionAction === 'clear') {
    if (selection.name) required();
    setReferences(proposal, id, '', '');
    return;
  }
  // A slot must quote a name the user actually supplied; no catalog is sent to the model.
  if (!selection.name.trim() || !instruction.includes(selection.name)) required();
  const matches = items.filter(item => item.name === selection.name);
  if (matches.length !== 1) required();
  const credential = matches[0]!;
  const binding = credentialBindingFor(credential, target);
  if (binding === undefined) throw new Error('inspection.authoring.credentialUnauthorized');
  setReferences(proposal, id, credential.reference, binding);
}
function validateUnchanged(
  nodes: AuthoringDraft['canvas']['nodes'],
  selected: Set<string>,
  items: Credential[],
  target: string
) {
  for (const node of nodes) {
    if (selected.has(node.id)) continue;
    const data = (node.data ?? {}) as Record<string, unknown>;
    if (data.sessionRef) continue;
    if (!data.credentialRef) required();
    const item = items.find(item => item.reference === data.credentialRef);
    if (
      !item ||
      !credentialBindingValid(
        item,
        target,
        typeof data.credentialBindingRef === 'string' ? data.credentialBindingRef : ''
      )
    )
      throw new Error('inspection.authoring.credentialUnauthorized');
  }
}
function setReferences(proposal: AuthoringProposal, id: string, reference: string, binding: string) {
  const fields = { credentialRef: reference, credentialBindingRef: binding, sessionRef: '' };
  const addition = proposal.additions.find(node => node.id === id);
  if (addition) addition.fields = { ...addition.fields, ...fields };
  else for (const [field, value] of Object.entries(fields)) proposal.changes.push({ nodeId: id, field, value });
}
function required(): never {
  throw new Error('inspection.authoring.credentialRequired');
}
