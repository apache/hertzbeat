/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { z } from 'zod';

import { apiFetch } from './http-client';

export type PageResult<T> = {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
};

const apiEnvelopeSchema = z
  .object({
    code: z.number().int(),
    msg: z.string().nullable().optional(),
    data: z.unknown()
  })
  .strict();

type ApiMessageErrorDetails = {
  data?: unknown;
  code?: number;
  status?: number;
  cause?: unknown;
};

export class ApiMessageError extends Error {
  readonly data: unknown;
  readonly code: number | undefined;
  readonly status: number | undefined;
  override readonly cause: unknown;

  constructor(message: string, details: ApiMessageErrorDetails = {}) {
    super(message);
    this.name = 'ApiMessageError';
    this.data = details.data;
    this.code = details.code;
    this.status = details.status;
    this.cause = details.cause;
  }
}

export async function apiMessageGet(
  path: string,
  options?: Pick<RequestInit, 'signal'> & { preserveErrorEnvelope?: boolean }
): Promise<unknown> {
  if (!options?.preserveErrorEnvelope) return apiMessageRequest(path, options);
  const { preserveErrorEnvelope, ...request } = options;
  return apiMessageRequest(path, request, preserveErrorEnvelope);
}

export function apiMessagePost(path: string, data: unknown, options?: Pick<RequestInit, 'signal'>): Promise<unknown> {
  return apiMessageRequest(path, jsonRequest('POST', data, options));
}

/** Preserves a structured backend diagnostic when an endpoint intentionally uses a non-2xx status. */
export function apiMessagePostWithErrorEnvelope(
  path: string,
  data: unknown,
  options?: Pick<RequestInit, 'signal'>
): Promise<unknown> {
  return apiMessageRequest(path, jsonRequest('POST', data, options), true);
}

export function apiMessagePostForm(
  path: string,
  data: FormData,
  options?: Pick<RequestInit, 'signal'>
): Promise<unknown> {
  return apiMessageRequest(path, { ...options, method: 'POST', body: data });
}

export function apiMessagePut(
  path: string,
  data: unknown,
  options?: Pick<RequestInit, 'signal' | 'headers'> & { preserveErrorEnvelope?: boolean }
): Promise<unknown> {
  const { preserveErrorEnvelope, ...request } = options ?? {};
  return apiMessageRequest(path, jsonRequest('PUT', data, request), preserveErrorEnvelope);
}

export function apiMessagePatch(
  path: string,
  data: unknown,
  options?: Pick<RequestInit, 'signal' | 'headers'>
): Promise<unknown> {
  return apiMessageRequest(path, jsonRequest('PATCH', data, options));
}

export function apiMessageDelete(path: string, options?: Pick<RequestInit, 'signal' | 'headers'>): Promise<unknown> {
  return apiMessageRequest(path, { ...options, method: 'DELETE' });
}

async function apiMessageRequest(path: string, init?: RequestInit, preserveErrorEnvelope = false): Promise<unknown> {
  let response: Response;
  try {
    response = await apiFetch(path, init);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Request failed';
    throw new ApiMessageError(message, { cause });
  }
  if (!response.ok) {
    if (preserveErrorEnvelope) {
      const message = await parseApiEnvelope(response);
      throw new ApiMessageError(message.msg ?? `Request failed with status ${response.status}`, {
        code: message.code,
        data: message.data,
        status: response.status
      });
    }
    throw new ApiMessageError(`Request failed with status ${response.status}`, { status: response.status });
  }
  const message = await parseApiEnvelope(response);
  if (message.code !== 0) {
    throw new ApiMessageError(message.msg ?? 'Request failed', { code: message.code, status: response.status });
  }
  return message.data;
}

async function parseApiEnvelope(response: Response) {
  try {
    const result = apiEnvelopeSchema.safeParse(await response.json());
    if (result.success) return result.data;
  } catch {
    // Invalid JSON and invalid envelopes share one redacted public failure.
  }
  throw new ApiMessageError('Invalid API response', { status: response.status });
}

function jsonRequest(
  method: 'POST' | 'PUT' | 'PATCH',
  data: unknown,
  options?: Pick<RequestInit, 'signal' | 'headers'>
): RequestInit {
  const headers = new Headers(options?.headers);
  headers.set('Content-Type', 'application/json');
  return {
    ...options,
    method,
    headers,
    body: JSON.stringify(data)
  };
}
