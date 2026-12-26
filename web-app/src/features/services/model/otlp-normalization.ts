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

export const renameKinds = ['SERVICE', 'ENVIRONMENT', 'RESOURCE'] as const;
export const telemetrySignals = ['TRACES', 'LOGS', 'METRICS'] as const;
export const tagSources = ['CATALOG', 'ATTRIBUTE', 'FIXED'] as const;

const dimension = z.string().nullish();
const selector = z
  .object({
    service: dimension,
    namespace: dimension,
    environment: dimension,
    tags: z.record(z.string(), z.string()).nullish()
  })
  .nullish();
const baseRule = z.object({ id: z.string(), enabled: z.boolean(), selector });
const renameRule = baseRule.extend({ kind: z.enum(renameKinds), pattern: z.string(), replacement: z.string() });
const tagRule = baseRule.extend({
  key: z.string(),
  value: z.string(),
  source: z.enum(tagSources),
  signals: z.array(z.enum(telemetrySignals))
});
const integrationName = z.object({ baseService: z.string().min(1), overrideService: z.string().min(1) });
const integrationPolicy = z.object({ all: z.boolean(), selected: z.array(integrationName) });
export const overridePageSchema = z.object({
  rows: z.array(
    integrationName.extend({ spans: z.number().int().positive(), migratedSpans: z.number().int().nonnegative() })
  ),
  more: z.boolean()
});
export const overrideAssetsSchema = z.object({
  dashboards: z.array(z.object({ key: z.string(), title: z.string(), spanFilter: z.boolean() })),
  monitors: z.array(
    z.object({
      id: z
        .string()
        .regex(/^[1-9]\d*$/u)
        .transform(Number)
        .pipe(z.number().int().positive()),
      name: z.string()
    })
  )
});
export type IntegrationName = z.infer<typeof integrationName>;
export type IntegrationPolicy = z.infer<typeof integrationPolicy>;
export type IntegrationPage = z.infer<typeof overridePageSchema>;

export function sameIntegration(left: IntegrationName, right: IntegrationName) {
  return left.baseService === right.baseService && left.overrideService === right.overrideService;
}

export const policySchema = z.object({
  revision: z.number().int().nonnegative(),
  rules: z.array(renameRule),
  tagRules: z.array(tagRule).default([]),
  integrationOverrides: integrationPolicy.default({ all: false, selected: [] })
});
const endpoint = z.object({ service: dimension, namespace: dimension, environment: dimension, resource: dimension });
const count = z.object({ services: z.number().int().nonnegative(), resources: z.number().int().nonnegative() });
export const previewSchema = z.object({
  before: count,
  after: count,
  truncated: z.boolean(),
  rows: z.array(
    z.object({
      input: endpoint,
      output: endpoint,
      changes: z.array(
        z.object({ field: z.enum(renameKinds), before: z.string(), after: z.string(), ruleId: z.string() })
      ),
      tags: z.array(z.object({ key: z.string(), value: z.string(), ruleId: z.string(), source: z.enum(tagSources) })),
      signals: z.array(z.enum(['traces', 'logs', 'metrics']))
    })
  )
});

export type NormalizationPolicy = z.infer<typeof policySchema>;
export type RenameRule = z.infer<typeof renameRule>;
export type TagRule = z.infer<typeof tagRule>;
export type NormalizationPreview = z.infer<typeof previewSchema>;
export type NormalizationEndpoint = z.infer<typeof endpoint>;
export type NormalizationScope = {
  start: number;
  end: number;
  search?: string | undefined;
  environment?: string | undefined;
};

function ruleId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('');
}

export function newRename(): RenameRule {
  return { id: ruleId(), kind: 'SERVICE', enabled: true, pattern: '', replacement: '' };
}

export function newTag(): TagRule {
  return {
    id: ruleId(),
    enabled: true,
    key: 'team.name',
    source: 'CATALOG',
    value: 'team',
    signals: [...telemetrySignals]
  };
}
