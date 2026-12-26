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

import type { DashboardResource } from '@perses-dev/client';
import { dashboardMonitorSelectorSchema } from '../datasource/hertzbeat-query-contract';
import { z } from 'zod';

import { dashboardLayoutSchema, dashboardPanelIdSchema, validDashboardLayout } from './hertzbeat-dashboard-layout';
import { dashboardDisplaySchema, dashboardPanelSchema } from './hertzbeat-dashboard-panel';
import { validQueryVariables } from './hertzbeat-dashboard-query';
import { dashboardLinksSchema, dashboardPlainTextSchema } from './hertzbeat-dashboard-text';
import { dashboardVariablesSchema } from './hertzbeat-dashboard-variables';

const tagsSchema = z
  .array(
    dashboardPlainTextSchema
      .min(1)
      .max(64)
      .refine(value => value.trim() === value)
  )
  .max(16)
  .refine(tags => new Set(tags).size === tags.length && JSON.stringify(tags).length <= 512);
const timezoneSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z][A-Za-z0-9_+./-]*$/u)
  .refine(value => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
const documentSchema = z
  .object({
    kind: z.literal('Dashboard'),
    metadata: z
      .object({
        name: z.string().regex(/^[A-Za-z0-9_.-]{1,75}$/u),
        project: z.literal('hertzbeat'),
        tags: tagsSchema.optional()
      })
      .strict(),
    spec: z
      .object({
        display: dashboardDisplaySchema,
        links: dashboardLinksSchema.optional(),
        annotations: z
          .array(
            z
              .object({
                display: z
                  .object({
                    name: dashboardPlainTextSchema.min(1).max(128),
                    description: dashboardPlainTextSchema.max(256).optional(),
                    color: z
                      .string()
                      .regex(/^#[0-9a-f]{6}$/iu)
                      .optional(),
                    hidden: z.boolean().optional()
                  })
                  .strict(),
                plugin: z.object({ kind: z.literal('HertzBeatAlertEvents'), spec: z.object({}).strict() }).strict()
              })
              .strict()
          )
          .max(1)
          .optional(),
        duration: z.enum(['15m', '30m', '1h', '6h', '24h']),
        refreshInterval: z.enum(['0s', '30s', '1m']).optional(),
        timezone: timezoneSchema.optional(),
        variables: dashboardVariablesSchema,
        monitorSelector: dashboardMonitorSelectorSchema.optional(),
        panels: z
          .preprocess(
            (value, context) => {
              if (value !== null && typeof value === 'object' && Object.hasOwn(value, '__proto__')) {
                context.addIssue({ code: 'custom', message: 'Reserved panel identifier' });
              }
              return value;
            },
            z.record(dashboardPanelIdSchema, dashboardPanelSchema)
          )
          .refine(panels => Object.keys(panels).length <= 24),
        layouts: z.tuple([dashboardLayoutSchema], dashboardLayoutSchema).refine(layouts => layouts.length <= 24)
      })
      .strict()
  })
  .strict()
  .refine(
    document =>
      validDashboardLayout(
        document.spec.layouts,
        Object.keys(document.spec.panels),
        new Set(document.spec.variables.map(v => v.spec.name))
      ),
    'Layout must contain every panel exactly once without overlap'
  )
  .refine(document => {
    const names = new Set<string>(document.spec.variables.map(variable => variable.spec.name));
    return Object.values(document.spec.panels).every(panel =>
      panel.spec.queries.every(
        ({ spec: { plugin } }) =>
          validQueryVariables(plugin.spec.query, names) &&
          followsCompatibleMonitor(plugin.spec.query, document.spec.monitorSelector?.app)
      )
    );
  }, 'Unsupported or unresolved variable reference');

function followsCompatibleMonitor(
  query: z.infer<typeof import('./hertzbeat-dashboard-query').dashboardQuerySchema>,
  app?: string
) {
  return (
    query.signal !== 'metrics' ||
    query.queryKind !== 'time-series' ||
    query.metric.monitor?.mode !== 'follow' ||
    query.metric.monitor.app === app
  );
}

export type HertzBeatDashboardDocument = z.infer<typeof documentSchema> & DashboardResource;

class HertzBeatDashboardSizeError extends Error {
  constructor() {
    super('Dashboard document exceeds the UTF-8 storage limit');
  }
}

export function parseHertzBeatDashboardDocument(value: unknown): HertzBeatDashboardDocument {
  z.json().parse(value);
  if (new TextEncoder().encode(JSON.stringify(value)).length > 65_535) {
    throw new HertzBeatDashboardSizeError();
  }
  // JSON validation excludes undefined optional values permitted by Zod inference.
  return documentSchema.parse(value) as HertzBeatDashboardDocument;
}

export function hertzBeatDashboardProblem(value: unknown): {
  code: 'structure' | 'field' | 'layout' | 'references' | 'documentSize';
  path?: string;
} | null {
  try {
    parseHertzBeatDashboardDocument(value);
    return null;
  } catch (error) {
    if (error instanceof HertzBeatDashboardSizeError) return { code: 'documentSize' };
    const issue = error instanceof z.ZodError ? error.issues[0] : undefined;
    if (issue?.message === 'Layout must contain every panel exactly once without overlap') return { code: 'layout' };
    if (issue?.message === 'Unsupported or unresolved variable reference') return { code: 'references' };
    const path = issue?.path.map(String).join('.').slice(0, 120);
    return path ? { code: 'field', path } : { code: 'structure' };
  }
}
