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

// Gson omits null record fields by default, so nullable Java fields may be absent.
const inspectionStepResultSchema = z.object({
  index: z.number(),
  nodeId: z
    .string()
    .nullable()
    .optional()
    .transform(value => value ?? null),
  type: z.string(),
  status: z.string(),
  durationMs: z
    .number()
    .nullable()
    .optional()
    .transform(value => value ?? null),
  failureKind: z
    .string()
    .nullable()
    .optional()
    .transform(value => value ?? null)
});

export type InspectionStepResult = z.infer<typeof inspectionStepResultSchema>;

export function parseInspectionStepResults(value: string): InspectionStepResult[] | null {
  try {
    const parsed: unknown = JSON.parse(value);
    const result = z.array(inspectionStepResultSchema).safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
