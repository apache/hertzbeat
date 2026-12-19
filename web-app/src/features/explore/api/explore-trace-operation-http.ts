/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
import { apiFetch } from '@/core/http/http-client';
import { ApiMessageError } from '@/core/http/api-message';
import { TRACE_OPERATION_QUERY_PATH, type serializeTraceOperationRequest } from './explore-trace-operation-request';
import { TraceOperationIncompatibleError } from '../model/explore-trace-operation-error';

/** This versioned endpoint returns a bare result; the shared browser transport still owns auth, CSRF and cancellation. */
export async function postTraceOperationQuery(
  body: ReturnType<typeof serializeTraceOperationRequest>,
  signal?: AbortSignal,
  source?: string
): Promise<unknown> {
  let response: Response;
  try {
    response = await apiFetch(
      source === 'self' ? `${TRACE_OPERATION_QUERY_PATH}?source=self` : TRACE_OPERATION_QUERY_PATH,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(body.shape === 'spans' ? { 'X-HertzBeat-Span-Display': 'v2' } : {})
        },
        body: JSON.stringify(body),
        signal: signal ?? null
      }
    );
  } catch (cause) {
    throw new ApiMessageError(cause instanceof Error ? cause.message : 'Request failed', { cause });
  }
  if (!response.ok)
    throw new ApiMessageError(`Request failed with status ${response.status}`, { status: response.status });
  try {
    return await response.json();
  } catch {
    throw new TraceOperationIncompatibleError();
  }
}
