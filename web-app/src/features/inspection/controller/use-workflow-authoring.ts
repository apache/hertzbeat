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
import { useEffect, useRef, useState } from 'react';
import { proposeAuthoring } from '../api/authoring-api';
import { compileGraphDefinition } from '../flowgram/graph-definition';
import {
  applyAuthoringProposal,
  authoringNodes,
  undoAuthoring,
  withAuthoringVision,
  type AuthoringDraft,
  type AuthoringInputs,
  type AuthoringProposal,
  type AuthoringTransaction
} from '../model/authoring';
type Options = {
  initial?: AuthoringInputs | undefined;
  snapshot: () => AuthoringDraft;
  replace: (draft: AuthoringDraft) => void;
};
function useAuthoringProposal(options: Options) {
  const [open, setOpen] = useState(Boolean(options.initial));
  const inputs = useAuthoringInputs(options.initial);
  const { instruction, model, vision, scope } = inputs;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ base: AuthoringDraft; proposal: AuthoringProposal }>();
  const request = useRef(0);
  const pending = useRef(false);
  useEffect(
    () => () => {
      request.current++;
    },
    []
  );
  const close = () => {
    request.current++;
    setOpen(false);
    setPreview(undefined);
    setError('');
  };
  const generate = async () => {
    if (pending.current || !model || !instruction.trim()) return;
    pending.current = true;
    const generation = ++request.current;
    const base = structuredClone(options.snapshot());
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      const proposal = await proposeAuthoring({
        modelProfile: model,
        instruction,
        scopeNodeId: scope,
        nodes: authoringNodes(base.canvas),
        edges: base.canvas.edges.map(({ sourceNodeID, targetNodeID }) => ({ sourceNodeID, targetNodeID }))
      });
      if (request.current !== generation) return;
      const prepared = prepareProposal(base, proposal, vision);
      if (request.current === generation) setPreview({ base, proposal: prepared });
    } catch (failure) {
      if (request.current === generation) setError(authoringError(failure));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return {
    open,
    setOpen,
    ...inputs,
    busy,
    error,
    setError,
    preview,
    generate,
    close
  };
}
export function useWorkflowAuthoring(options: Options) {
  const state = useAuthoringProposal(options);
  const { preview, vision, close, setError } = state;
  const [transaction, setTransaction] = useState<AuthoringTransaction>();
  const apply = () => {
    if (!preview) return;
    try {
      const next = applyAuthoringProposal(options.snapshot(), preview.base, preview.proposal, vision);
      compileGraphDefinition(next.after.canvas);
      options.replace(structuredClone(next.after));
      setTransaction(next);
      close();
    } catch (failure) {
      setError(authoringError(failure));
    }
  };
  const undo = () => {
    if (!transaction) return;
    try {
      options.replace(undoAuthoring(options.snapshot(), transaction));
      setTransaction(undefined);
      setError('');
    } catch (failure) {
      setError(authoringError(failure));
    }
  };
  return {
    ...state,
    show: () => {
      setError('');
      state.setOpen(true);
    },
    apply,
    undo,
    canUndo: Boolean(transaction)
  };
}

function authoringError(failure: unknown) {
  if (!(failure instanceof Error)) return 'inspection.authoring.failed';
  if (
    ['LEGACY_WORKFLOW_REBUILD_REQUIRED', 'BROWSER_PHASE_ORDER_INVALID', 'BROWSER_READINESS_REQUIRED'].includes(
      failure.message
    )
  )
    return `inspection.execution.error.${failure.message}`;
  if (failure.message.startsWith('inspection.authoring.')) return failure.message;
  if (failure.message === 'INVALID_AUTHORING_PROPOSAL_EMPTY') return 'inspection.authoring.clarify';
  if (failure.message.startsWith('INVALID_AUTHORING_PROPOSAL')) return 'inspection.authoring.invalid';
  const reasons: Record<string, string> = {
    AUTHORING_TIMEOUT: 'timeout',
    AUTHORING_BUSY: 'busy',
    AUTHORING_UNAVAILABLE: 'unavailable',
    INVALID_AUTHORING_REQUEST: 'invalidRequest',
    AUTHORING_CANCELLED: 'cancelled'
  };
  const reason = failure.name === 'TimeoutError' ? 'timeout' : reasons[failure.message];
  return `inspection.authoring.${reason ?? 'failed'}`;
}

function useAuthoringInputs(initial?: AuthoringInputs) {
  const [instruction, setInstruction] = useState(initial?.instruction ?? '');
  const [model, setModel] = useState(initial?.model ?? '');
  const [vision, setVision] = useState(initial?.vision ?? '');
  const [scope, setScope] = useState(initial?.scope ?? '');
  return { instruction, setInstruction, model, setModel, vision, setVision, scope, setScope };
}

function prepareProposal(base: AuthoringDraft, proposal: AuthoringProposal, vision: string) {
  if (
    proposal.name ||
    proposal.credentialSelections?.length ||
    proposal.additions.some(node => node.type !== 'naturalCheck') ||
    proposal.changes.some(change => {
      const node = base.canvas.nodes.find(item => item.id === change.nodeId);
      return !(
        (node?.type === 'naturalCheck' && change.field === 'prompt') ||
        (node?.type === 'stepGroup' && change.field === 'operations')
      );
    })
  )
    throw new Error('inspection.authoring.invalid');
  compileGraphDefinition(applyAuthoringProposal(base, base, proposal, vision).after.canvas);
  return withAuthoringVision(base, proposal, vision);
}
