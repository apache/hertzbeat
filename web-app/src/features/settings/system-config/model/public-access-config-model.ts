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

export type PublicAccessConfig = {
  publicBaseUrl: string | null;
  serverOtlpHttpEndpoint: string | null;
  serverOtlpGrpcEndpoint: string | null;
};

export type PublicAccessConfigDraft = {
  publicBaseUrl: string;
  serverOtlpHttpEndpoint: string;
  serverOtlpGrpcEndpoint: string;
};

export function createPublicAccessConfigDraft(config: PublicAccessConfig): PublicAccessConfigDraft {
  return {
    publicBaseUrl: config.publicBaseUrl ?? '',
    serverOtlpHttpEndpoint: config.serverOtlpHttpEndpoint ?? '',
    serverOtlpGrpcEndpoint: config.serverOtlpGrpcEndpoint ?? ''
  };
}

export function buildPublicAccessConfigPayload(draft: PublicAccessConfigDraft): PublicAccessConfig {
  return {
    publicBaseUrl: normalizedOptionalAddress(draft.publicBaseUrl),
    serverOtlpHttpEndpoint: normalizedOptionalAddress(draft.serverOtlpHttpEndpoint),
    serverOtlpGrpcEndpoint: normalizedOptionalAddress(draft.serverOtlpGrpcEndpoint)
  };
}

export function publicAccessConfigDraftValid(draft: PublicAccessConfigDraft) {
  return (
    validAddress(draft.publicBaseUrl) &&
    validServerHttpEndpoint(draft.serverOtlpHttpEndpoint) &&
    validServerGrpcEndpoint(draft.serverOtlpGrpcEndpoint)
  );
}

export function validServerHttpEndpoint(value: string) {
  return validAddress(value) && !/\/v1\/(?:metrics|logs|traces)\/*$/i.test(value.trim());
}

export function validServerGrpcEndpoint(value: string) {
  const endpoint = value.trim();
  return !endpoint || (validAddress(endpoint) && /^https?:\/\/[^/]+\/?$/i.test(endpoint));
}

export function validPublicAccessAddresses(draft: PublicAccessConfigDraft) {
  return (
    validAddress(draft.publicBaseUrl) &&
    validAddress(draft.serverOtlpHttpEndpoint) &&
    validAddress(draft.serverOtlpGrpcEndpoint)
  );
}

export function samePublicAccessConfig(left: PublicAccessConfig, right: PublicAccessConfig) {
  return (
    left.publicBaseUrl === right.publicBaseUrl &&
    left.serverOtlpHttpEndpoint === right.serverOtlpHttpEndpoint &&
    left.serverOtlpGrpcEndpoint === right.serverOtlpGrpcEndpoint
  );
}

export function derivePublicAccessEndpoints(publicBaseUrl: string) {
  const value = publicBaseUrl.trim();
  if (!value || !validAddress(value)) return null;
  return { http: value.replace(/\/+$/, '') + '/api/otlp' };
}

function validAddress(value: string) {
  if (!value.trim()) return true;
  if (!/^https?:\/\/[^/]/i.test(value.trim()) || /[\s\\?#]/.test(value.trim())) return false;
  try {
    const url = new URL(value.trim());
    if (!url.hostname || url.username || url.password || wildcardHost(url.hostname) || url.port === '0') return false;
    return true;
  } catch {
    return false;
  }
}

function wildcardHost(value: string) {
  const host = value.toLowerCase().replace(/^\[|\]$/g, '');
  return host === '0.0.0.0' || host === '::' || host === '0:0:0:0:0:0:0:0';
}

function normalizedOptionalAddress(value: string) {
  return value.trim() || null;
}
