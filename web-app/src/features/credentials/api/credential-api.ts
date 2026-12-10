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
import { z } from 'zod';
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import type { CredentialWrite } from '../model/credential-contract';

const credentialEndpoint = '/api/managed-credentials';
const binding = z.object({ reference: z.string(), targetOrigin: z.string(), revoked: z.boolean() }).strict();
const credential = z
  .object({
    id: z.string(),
    reference: z.string(),
    version: z.number().int(),
    name: z.string(),
    kind: z.literal('WEB_LOGIN'),
    targetOrigin: z.string(),
    bindings: z.array(binding).default([]),
    accountMask: z.string(),
    revoked: z.boolean(),
    updatedAt: z.number()
  })
  .strict();
const catalog = z.object({ encryptionReady: z.boolean(), items: z.array(credential) }).strict();
export const parseCredentialCatalog = (value: unknown) => catalog.parse(value);
export const loadCredentials = () => apiMessageGet(credentialEndpoint).then(parseCredentialCatalog);
export const saveCredential = (write: CredentialWrite, id?: string) =>
  apiMessagePostWithErrorEnvelope(
    id ? `${credentialEndpoint}/${encodeURIComponent(id)}/revisions` : credentialEndpoint,
    write
  ).then(value => credential.parse(value));
export const revokeCredential = (id: string, expectedVersion: number) =>
  apiMessagePostWithErrorEnvelope(`${credentialEndpoint}/${encodeURIComponent(id)}/revoke`, { expectedVersion });

export const loadCredentialRevision = (reference: string) =>
  apiMessageGet(`${credentialEndpoint}/revisions/${encodeURIComponent(reference)}`).then(value =>
    credential.parse(value)
  );

export const authorizeCredentialTarget = (reference: string, targetOrigin: string) =>
  apiMessagePostWithErrorEnvelope(`${credentialEndpoint}/revisions/${encodeURIComponent(reference)}/targets`, {
    targetOrigin
  }).then(value => binding.parse(value));
export const revokeCredentialTarget = (reference: string, binding: string) =>
  apiMessagePostWithErrorEnvelope(
    `${credentialEndpoint}/revisions/${encodeURIComponent(reference)}/targets/${encodeURIComponent(binding)}/revoke`,
    {}
  );
