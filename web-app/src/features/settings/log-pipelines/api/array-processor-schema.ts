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
import { pipelineFormats } from '../model/log-pipeline';

const target = z.string();
const root = { type: z.literal('array'), source: z.string() };
export const arrayProcessor = z.discriminatedUnion('operation', [
  z.object({ ...root, operation: z.literal('select'), target, filter: z.string(), valueToExtract: z.string() }),
  z.object({ ...root, operation: z.literal('length'), target }),
  z.object({ ...root, operation: z.literal('append'), target, preserveSource: z.boolean().default(false) }),
  z.object({
    ...root,
    operation: z.literal('key-value'),
    target: target.nullish().transform(v => v || undefined),
    keyToExtract: z.string(),
    valueToExtract: z.string(),
    overrideTarget: z.boolean().default(false)
  })
]);
export const calculations = [
  z.object({
    type: z.literal('arithmetic'),
    expression: z.string(),
    target,
    replaceMissing: z.boolean().default(false)
  }),
  z.object({
    type: z.literal('string_builder'),
    template: z.string(),
    target,
    replaceMissing: z.boolean().default(false)
  })
] as const;
export const category = z.object({
  type: z.literal('category'),
  target,
  categories: z.array(z.object({ name: z.string(), query: z.string() }))
});
const step = z.discriminatedUnion('type', [
  ...calculations,
  z.object({
    type: z.literal('remapper'),
    source: z.string(),
    fallbackSources: z
      .array(z.string())
      .nullish()
      .transform(sources => (sources?.length ? sources : undefined)),
    target,
    format: z
      .enum(pipelineFormats)
      .nullish()
      .transform(v => v ?? 'auto'),
    preserveSource: z.boolean().default(false),
    overrideTarget: z.boolean().default(false)
  }),
  category
]);
export const arrayMap = z.object({
  type: z.literal('array_map'),
  source: z.string(),
  target,
  preserveSource: z.boolean().default(true),
  processors: z.array(step)
});
