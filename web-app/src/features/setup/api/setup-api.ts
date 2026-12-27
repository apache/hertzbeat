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

import { apiFetch } from '@/core/http/http-client';
import { reportSetupStatusFailure } from './setup-status-diagnostics';

import type { SetupErrorCode } from '../model/setup-contract';
import type { SetupAdministratorRequest } from '../model/setup-administrator';
import type {
  SetupConfigurationRequest,
  SetupExportRequest,
  SetupValidationRequest
} from '../model/setup-configuration';
import type { SetupCompleteRequest, SetupOptionsRequest } from '../model/setup-optional';
import { parseSetupUnlockResponse } from './setup-access-schema';
import { parseAdministratorResponse } from './setup-administrator-schema';
import { parseConfigurationResponse, parseValidationResponse } from './setup-configuration-schema';
import { parseSetupOperation } from './setup-operation-schema';
import { parseSetupCompleteResponse, parseSetupOptionsResponse } from './setup-optional-schema';
import { parseSetupError, parseSetupStatus } from './setup-schema';

const setupApiPaths = {
  status: '/api/setup/status',
  unlock: '/api/setup/unlock',
  operation: (operationId: string) => `/api/setup/operations/${encodeURIComponent(operationId)}`,
  validate: '/api/setup/validate',
  configuration: '/api/setup/configuration',
  administrator: '/api/setup/administrator',
  options: '/api/setup/options',
  complete: '/api/setup/complete',
  export: '/api/setup/export'
};

const readOptions: RequestInit = { method: 'GET', credentials: 'include', cache: 'no-store' };

export async function loadSetupStatus(signal?: AbortSignal) {
  const response = await request(setupApiPaths.status, withSignal(readOptions, signal));
  try {
    return parseSetupStatus(await responseJson(response));
  } catch (error) {
    reportSetupStatusFailure('contract', error, response);
    throw error;
  }
}

export async function loadSetupOperation(operationId: string, signal?: AbortSignal) {
  const response = await request(setupApiPaths.operation(operationId), withSignal(readOptions, signal));
  return parseSetupOperation(await responseJson(response));
}

export async function unlockSetup(code: string, signal?: AbortSignal) {
  const response = await request(setupApiPaths.unlock, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
    ...(signal ? { signal } : {})
  });
  return parseSetupUnlockResponse(await responseJson(response));
}

export async function validateSetupSection(value: SetupValidationRequest, signal?: AbortSignal) {
  const response = await request(setupApiPaths.validate, post(value, signal));
  return parseValidationResponse(await responseJson(response));
}

export async function configureSetup(value: SetupConfigurationRequest, signal?: AbortSignal) {
  const response = await request(setupApiPaths.configuration, post(value, signal));
  return parseConfigurationResponse(await responseJson(response));
}

export async function createSetupAdministrator(value: SetupAdministratorRequest, signal?: AbortSignal) {
  const response = await request(setupApiPaths.administrator, post(value, signal));
  return parseAdministratorResponse(await responseJson(response));
}

export async function saveSetupOptions(value: SetupOptionsRequest, signal?: AbortSignal) {
  const response = await request(setupApiPaths.options, post(value, signal));
  return parseSetupOptionsResponse(await responseJson(response));
}

export async function completeSetup(value: SetupCompleteRequest, signal?: AbortSignal) {
  const response = await request(setupApiPaths.complete, post(value, signal));
  return parseSetupCompleteResponse(await responseJson(response));
}

export type SetupExportArtifact = { blob: Blob; fileName: string; mediaType: string };

export async function exportSetupConfiguration(
  value: SetupExportRequest,
  signal?: AbortSignal
): Promise<SetupExportArtifact> {
  const response = await request(setupApiPaths.export, post(value, signal));
  const metadata = attachmentMetadata(response.headers);
  return { ...metadata, blob: await response.blob() };
}

export class SetupRequestError extends Error {
  constructor(
    readonly kind: 'unavailable' | 'http' | 'contract',
    readonly status?: number,
    readonly errorCode?: SetupErrorCode
  ) {
    super('Setup request failed');
    this.name = 'SetupRequestError';
  }
}

async function request(path: string, init: RequestInit) {
  let response: Response;
  try {
    response = await apiFetch(path, init);
  } catch (error) {
    if (path === setupApiPaths.status) reportSetupStatusFailure('transport', error);
    throw normalizeTransportFailure(error);
  }
  if (response.ok) return response;
  const failure = await httpFailure(response);
  if (path === setupApiPaths.status) reportSetupStatusFailure('http', failure, response);
  throw failure;
}

async function httpFailure(response: Response) {
  let errorCode: SetupErrorCode | undefined;
  try {
    errorCode = parseSetupError(await response.json()).errorCode;
  } catch (error) {
    if (isAbortError(error)) throw error;
    // Error bodies are optional transport evidence; never expose raw server content.
  }
  return new SetupRequestError('http', response.status, errorCode);
}

async function responseJson(response: Response) {
  try {
    return (await response.json()) as unknown;
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new SetupRequestError('contract', response.status);
  }
}

function withSignal(options: RequestInit, signal?: AbortSignal): RequestInit {
  return signal ? { ...options, signal } : options;
}

function post(
  body:
    | SetupValidationRequest
    | SetupConfigurationRequest
    | SetupExportRequest
    | SetupAdministratorRequest
    | SetupOptionsRequest
    | SetupCompleteRequest,
  signal?: AbortSignal
): RequestInit {
  return {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {})
  };
}

function attachmentMetadata(headers: Headers) {
  const disposition = headers.get('Content-Disposition') ?? '';
  const mediaType = (headers.get('Content-Type') ?? '').split(';', 1)[0]?.trim() ?? '';
  const noStore = (headers.get('Cache-Control') ?? '').toLowerCase().includes('no-store');
  const fileName = /^attachment;\s*filename="([A-Za-z0-9._-]+)"$/i.exec(disposition)?.[1];
  if (!noStore || !fileName || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mediaType)) {
    throw new SetupRequestError('contract');
  }
  return { fileName, mediaType };
}

function isAbortError(error: unknown): error is Error & { name: 'AbortError' } {
  return (error instanceof Error || error instanceof DOMException) && error.name === 'AbortError';
}

function normalizeTransportFailure(error: unknown) {
  if (isAbortError(error)) return error;
  return new SetupRequestError('unavailable');
}
