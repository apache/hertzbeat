/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
export const TRACE_OPERATION_CONTRACT = 'trace-operation-set/v1' as const;
export type TraceOperationState = {
  contract: typeof TRACE_OPERATION_CONTRACT;
  operationSet: { match: 'include' | 'exclude'; values: string[] } | null;
};
export const TRACE_OPERATION_EMPTY = JSON.stringify({ contract: TRACE_OPERATION_CONTRACT, operationSet: null });
export function validOperationLiteral(value: string) {
  if (!value || new TextEncoder().encode(value).length > 4096) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127 || (code >= 0xdc00 && code <= 0xdfff)) return false;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    }
  }
  return true;
}
export function parseTraceOperation(raw: string | undefined): TraceOperationState | undefined {
  if (raw === undefined) return undefined;
  try {
    const state: unknown = JSON.parse(raw);
    if (!state || typeof state !== 'object' || Array.isArray(state)) return undefined;
    if (
      Object.keys(state).length !== 2 ||
      !('contract' in state) ||
      state.contract !== TRACE_OPERATION_CONTRACT ||
      !('operationSet' in state)
    )
      return undefined;
    const operationSet = parseOperationSet(state.operationSet);
    return operationSet === undefined ? undefined : { contract: TRACE_OPERATION_CONTRACT, operationSet };
  } catch {
    return undefined;
  }
}

function parseOperationSet(set: unknown): TraceOperationState['operationSet'] | undefined {
  if (set === null) return null;
  if (!set || typeof set !== 'object' || Array.isArray(set) || Object.keys(set).length !== 2) return undefined;
  if (!('match' in set) || (set.match !== 'include' && set.match !== 'exclude') || !('values' in set)) return undefined;
  return validOperationValues(set.values) ? { match: set.match, values: set.values } : undefined;
}

function validOperationValues(values: unknown): values is string[] {
  if (!Array.isArray(values) || values.length === 0 || values.length > 100) return false;
  const literals: unknown[] = values;
  if (!literals.every((value): value is string => typeof value === 'string' && validOperationLiteral(value)))
    return false;
  return (
    new Set(literals).size === literals.length &&
    literals.reduce((bytes, value) => bytes + new TextEncoder().encode(value).length, 0) <= 32768
  );
}
export function validDraftOperation(raw: string | undefined) {
  return !raw || !!parseTraceOperation(raw);
}
export function encodeTraceOperation(state: TraceOperationState) {
  const raw = JSON.stringify(state);
  if (!parseTraceOperation(raw)) throw new Error('Invalid physical trace operation selection');
  return raw;
}

export function validTraceQueryMode(
  query: { traceOperation?: string | undefined; traceStructure?: string | undefined },
  structureValid: boolean
) {
  if (!structureValid) return false;
  if (query.traceOperation === undefined) return true;
  return !!parseTraceOperation(query.traceOperation) && query.traceStructure === undefined;
}
