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

import { describe, expect, it } from 'vitest';

import { buildInspectionPlanScreenshotPath } from './plan-api';

describe('independent inspection plan API paths', () => {
  it('binds screenshot lookup to a plan and persisted run identity', () => {
    expect(buildInspectionPlanScreenshotPath(22, '01234567-89ab-cdef-0123-456789abcdef')).toBe(
      '/api/browser-inspections/plans/22/runs/01234567-89ab-cdef-0123-456789abcdef/screenshot'
    );
  });

  it('rejects path-like plan or run identities', () => {
    expect(() => buildInspectionPlanScreenshotPath(0, '01234567-89ab-cdef-0123-456789abcdef')).toThrow(
      'Inspection screenshot identity is invalid'
    );
    expect(() => buildInspectionPlanScreenshotPath(22, '../secret')).toThrow(
      'Inspection screenshot identity is invalid'
    );
  });
});
