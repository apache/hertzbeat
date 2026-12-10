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
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import type { VariableWrite } from '../model/shared-variable';
const endpoint = '/api/shared-variables';
const item = z
  .object({
    id: z.string().uuid(),
    reference: z.string(),
    version: z.number().int(),
    name: z.string(),
    type: z.enum(['TEXT', 'NUMBER', 'BOOLEAN']),
    valueJson: z.string(),
    updatedAt: z.number()
  })
  .strict();
export const loadSharedVariables = () => apiMessageGet(endpoint).then(value => z.array(item).parse(value));
export const saveSharedVariable = (write: VariableWrite, id?: string) =>
  apiMessagePostWithErrorEnvelope(id ? `${endpoint}/${encodeURIComponent(id)}/revisions` : endpoint, write).then(
    value => item.parse(value)
  );
