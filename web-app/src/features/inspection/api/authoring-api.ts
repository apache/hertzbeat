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
import { apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import type { AuthoringNode, AuthoringProposal } from '../model/authoring';
const authoringPath = '/api/inspection-authoring/proposals';
const prompt = z.string().trim().min(1).max(500);
const nodeId = z.string().min(1).max(128);
const change = z.discriminatedUnion('field', [
  z.object({ nodeId, field: z.literal('prompt'), value: prompt }).strict(),
  z
    .object({
      nodeId,
      field: z.literal('operations'),
      value: z
        .array(z.number().int().min(0).max(11))
        .min(1)
        .max(11)
        .refine(indexes => indexes.every((index, i) => i === 0 || index > indexes[i - 1]!))
    })
    .strict()
]);
export const authoringProposalSchema = z
  .object({
    generation: z
      .object({
        attempts: z.number().int().min(1).max(2),
        rejected: z
          .array(z.object({ reason: z.string(), path: z.string(), expected: z.string(), actual: z.string() }).strict())
          .max(1)
      })
      .strict()
      .nullable()
      .optional(),
    name: z.literal(''),
    credentialSelections: z.array(z.never()).max(0).optional(),
    changes: z.array(change).max(24),
    additions: z
      .array(
        z
          .object({
            id: nodeId,
            afterNodeId: nodeId,
            type: z.literal('naturalCheck'),
            fields: z.object({ prompt }).strict()
          })
          .strict()
      )
      .max(24)
  })
  .strict()
  .refine(({ changes, additions }) => changes.length + additions.length > 0 && changes.length + additions.length <= 24);
export const proposeAuthoring = (request: {
  modelProfile: string;
  instruction: string;
  scopeNodeId: string;
  nodes: AuthoringNode[];
  edges: { sourceNodeID: string; targetNodeID: string }[];
}) =>
  apiMessagePostWithErrorEnvelope(authoringPath, request).then((value): AuthoringProposal => {
    const parsed = authoringProposalSchema.parse(value);
    return { ...parsed, credentialSelections: [] };
  });
