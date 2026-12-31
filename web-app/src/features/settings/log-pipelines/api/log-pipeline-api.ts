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
import { arrayMap, arrayProcessor, calculations, category } from './array-processor-schema';
import { apiMessageGet, apiMessagePostWithErrorEnvelope, apiMessagePut } from '@/core/http/api-message';
import {
  decoderFormats,
  idFieldTypes,
  idFormats,
  logFieldTypes,
  pipelineFormats,
  type Pipeline,
  type PipelinePolicy,
  type PipelinePreview
} from '../model/log-pipeline';

const logPipelineEndpoint = '/api/logs/pipelines';
const count = z.number().int().nonnegative().safe();
const fieldSources = {
  source: z.string(),
  fallbackSources: z
    .array(z.string())
    .nullish()
    .transform(sources => (sources?.length ? sources : undefined))
};
const processor = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('lookup'),
    source: z.string(),
    target: z.string(),
    lookup: z.xor([
      z.object({ csv: z.string(), defaultValue: z.string().optional() }),
      z.object({ reference: z.object({ table: z.string(), column: z.string() }), defaultValue: z.string().optional() })
    ])
  }),
  z.object({
    type: z.literal('grok'),
    source: z.string().min(1),
    grok: z.object({
      matchRules: z.string().min(1),
      supportRules: z
        .string()
        .nullish()
        .transform(value => value ?? '')
    })
  }),
  category,
  arrayMap,
  arrayProcessor,
  ...calculations,
  z.object({ type: z.literal('decoder'), source: z.string(), target: z.string(), format: z.enum(decoderFormats) }),
  z.object({ type: z.literal('url'), ...fieldSources, target: z.string() }),
  z.object({ type: z.enum(logFieldTypes), ...fieldSources }),
  z.object({
    type: z.enum(idFieldTypes),
    ...fieldSources,
    format: z
      .enum(idFormats)
      .nullish()
      .transform(format => format ?? 'auto')
  }),
  z.object({ type: z.literal('exclude_attribute'), source: z.string() }),
  z.object({
    type: z.literal('remapper'),
    source: z.string(),
    target: z
      .string()
      .nullish()
      .transform(target => target ?? null),
    format: z
      .enum(pipelineFormats)
      .nullish()
      .transform(format => format ?? 'auto'),
    preserveSource: z.boolean().default(false),
    overrideTarget: z.boolean().default(false)
  })
]);
const pipelinesSchema = z.array(
  z.object({ name: z.string(), query: z.string(), enabled: z.boolean(), processors: z.array(processor) })
);
const policySchema = z.object({ workspace: z.string(), revision: count, pipelines: pipelinesSchema });
const previewSchema = z.object({
  workspace: z.string(),
  steps: z.array(
    z.object({
      name: z.string(),
      enabled: z.boolean(),
      matched: count,
      changed: count
    })
  ),
  output: z.string().min(1)
});

function inWorkspace<T extends { workspace: string }>(result: T, workspace: string) {
  if (result.workspace !== workspace) throw new Error('Unexpected log pipeline workspace');
  return result;
}

export async function loadPipelinePolicy(workspace: string, signal: AbortSignal): Promise<PipelinePolicy> {
  const data = await apiMessageGet(logPipelineEndpoint, { signal, preserveErrorEnvelope: true });
  return inWorkspace(policySchema.parse(data), workspace);
}

export async function savePipelinePolicy(
  workspace: string,
  revision: number,
  pipelines: Pipeline[]
): Promise<PipelinePolicy> {
  const data = await apiMessagePut(logPipelineEndpoint, { revision, pipelines }, { preserveErrorEnvelope: true });
  const saved = inWorkspace(policySchema.parse(data), workspace);
  if (
    saved.revision !== revision + 1 ||
    JSON.stringify(saved.pipelines) !== JSON.stringify(pipelinesSchema.parse(pipelines))
  )
    throw new Error('Unexpected log pipeline save response');
  return saved;
}

export async function previewPipelines(
  workspace: string,
  pipelines: Pipeline[],
  sample: string
): Promise<PipelinePreview> {
  const data = await apiMessagePostWithErrorEnvelope(logPipelineEndpoint + '/preview', { pipelines, sample });
  const result = inWorkspace(previewSchema.parse(data), workspace);
  if (
    result.steps.length !== pipelines.length ||
    result.steps.some(
      (step, i) =>
        step.name !== pipelines[i]?.name || step.enabled !== pipelines[i]?.enabled || step.changed > step.matched
    )
  )
    throw new Error('Unexpected log pipeline preview steps');
  return result;
}
