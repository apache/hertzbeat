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

import type { ProfileWrite } from '../model/model-contract';

const profileSchema = z
  .object({
    revisionId: z.string(),
    profileId: z.string(),
    version: z.number(),
    name: z.string(),
    providerUid: z.string(),
    providerType: z.string(),
    baseUrl: z.string(),
    model: z.string(),
    protocol: z.string().nullish(),
    capability: z.enum(['LANGUAGE', 'VISION']),
    modelFamily: z.string().nullish(),
    credentialConfigured: z.boolean(),
    credentialRevoked: z.boolean(),
    verificationStatus: z.string(),
    createdAt: z.number()
  })
  .strict();
export const parseProfiles = (value: unknown) => z.array(profileSchema).parse(value);
export const loadModelProfiles = () => apiMessageGet('/api/models/profiles').then(parseProfiles);
export const loadVisualFamilies = () =>
  apiMessageGet('/api/models/profiles/visual-families').then(value => z.array(z.string()).parse(value));
export const publishModelProfile = (write: ProfileWrite, id?: string) =>
  apiMessagePostWithErrorEnvelope(
    id ? `/api/models/profiles/${encodeURIComponent(id)}/revisions` : '/api/models/profiles',
    write
  ).then(value => profileSchema.parse(value));
