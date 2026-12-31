/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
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
