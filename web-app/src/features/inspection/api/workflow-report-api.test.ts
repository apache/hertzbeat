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
import { expect, it, vi } from 'vitest';
import { apiFetch } from '@/core/http/http-client';
import { loadRunReport, trajectorySchema } from './workflow-report-api';

vi.mock('@/core/http/http-client', () => ({ apiFetch: vi.fn() }));
it('retains observed cancellation metadata without inventing an absent request count', async () => {
  vi.mocked(apiFetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        name: 'Synthetic',
        counts: { passed: 0, failed: 0, incomplete: 1 },
        deliveries: [],
        checks: [
          {
            nodeId: 'check',
            nodeRunId: 'node-run',
            workflowRef: 'flow@1',
            action: 'inspection',
            title: '',
            state: 'FAILED',
            createdAt: 1,
            errorCode: 'RUNTIME_CANCELLED',
            executionMode: 'REAL_MODEL',
            cleanupStatus: 'COMPLETE',
            reportStatus: 'NOT_STARTED',
            stage: 'CANCELLED',
            unrecognizedField: 'must be omitted'
          }
        ]
      })
    )
  );
  const entry = (await loadRunReport('run')).checks[0];
  expect(entry).toMatchObject({ executionMode: 'REAL_MODEL', cleanupStatus: 'COMPLETE', stage: 'CANCELLED' });
  expect(entry).not.toHaveProperty('modelRequestsUsed');
  expect(entry).not.toHaveProperty('unrecognizedField');
});

function loginTrajectoryFixture() {
  return {
    name: 'Synthetic',
    counts: { passed: 1, failed: 0, incomplete: 0 },
    deliveries: [],
    checks: [
      {
        nodeId: 'check',
        nodeRunId: 'receipt',
        workflowRef: 'flow@1',
        action: 'inspection',
        title: 'Synthetic',
        state: 'COMPLETED',
        createdAt: 1,
        errorCode: '',
        steps: [
          {
            index: -100,
            type: 'login-controls',
            instruction: '',
            observed: '',
            status: 'PASSED',
            errorCode: '',
            evidence: {
              startedAt: 1,
              challenge: 'UNKNOWN',
              screenshotStatus: 'SECRET_PHASE',
              password: 'must-drop',
              network: {
                reason: 'LOGIN_NETWORK_ORIGIN_BLOCKED',
                method: 'POST',
                resourceType: 'xhr',
                outcome: 'BLOCKED_LOGIN',
                origin: 'https://foreign.invalid:8443',
                navigation: false,
                firstBlockedAt: 123,
                phase: 'login-submit',
                url: 'must-drop',
                body: 'must-drop'
              },
              controls: [{ role: 'password', ref: 'e1', type: 'password', value: 'must-drop' }]
            }
          }
        ]
      }
    ]
  };
}

it('keeps safe login evidence on the trajectory schema and strips unknown credential fields', () => {
  const base = loginTrajectoryFixture();
  const parsed = trajectorySchema.parse(base);
  expect(parsed.checks[0]!.steps![0]!.evidence!.controls[0]!.ref).toBe('e1');
  expect(parsed.checks[0]!.steps![0]!.evidence!.network).toMatchObject({
    method: 'POST',
    origin: 'https://foreign.invalid:8443',
    navigation: false,
    firstBlockedAt: 123,
    phase: 'login-submit'
  });
  expect(JSON.stringify(parsed)).not.toContain('must-drop');
  for (const origin of [
    'https://user:secret@foreign.invalid',
    'https://foreign.invalid/path?token=secret',
    'https://foreign.invalid#secret'
  ]) {
    const invalid = structuredClone(base);
    invalid.checks[0]!.steps[0]!.evidence.network.origin = origin;
    expect(trajectorySchema.parse(invalid).checks[0]!.steps![0]!.evidence!.network!.origin).toBeUndefined();
  }
  const legacy = structuredClone(base);
  for (const key of ['origin', 'navigation', 'firstBlockedAt', 'phase'])
    Reflect.deleteProperty(legacy.checks[0]!.steps[0]!.evidence.network, key);
  expect(trajectorySchema.parse(legacy).checks[0]!.steps![0]!.evidence!.network!.origin).toBeUndefined();
  expect(trajectorySchema.parse(legacy).checks[0]!.steps![0]!.evidence!.network!.firstBlockedAt).toBeUndefined();
});

it('retains only measured capture times within their own login step, including zero and the total', () => {
  const fixture = loginTrajectoryFixture();
  const check = fixture.checks[0]!;
  function parseStep(durationMs: number | undefined, timing: Record<string, unknown>) {
    const phase = {
      ...check.steps[0]!,
      type: 'login-navigation',
      durationMs,
      evidence: { startedAt: 1, challenge: 'UNKNOWN', screenshotStatus: 'PREFILLED_FIELDS', controls: [], ...timing }
    };
    return trajectorySchema.parse({ ...fixture, checks: [{ ...check, steps: [phase] }] }).checks[0]!.steps![0]!;
  }

  for (const [total, capture] of [
    [0, 0],
    [20411, 0],
    [20411, 712],
    [20411, 20411]
  ] as const) {
    const result = parseStep(total, { captureDurationMs: capture });
    expect(result.durationMs).toBe(total);
    expect(result.evidence).toHaveProperty('captureDurationMs', capture);
  }
  for (const value of [-1, 0.5, 20412, '0', null, false]) {
    const result = parseStep(20411, { captureDurationMs: value });
    expect(result.durationMs).toBe(20411);
    expect(result.evidence?.screenshotStatus).toBe('PREFILLED_FIELDS');
    expect(result.evidence).not.toHaveProperty('captureDurationMs');
  }
  expect(parseStep(20411, {}).evidence).not.toHaveProperty('captureDurationMs');
  expect(parseStep(undefined, { captureDurationMs: 0 }).evidence).not.toHaveProperty('captureDurationMs');
});

it('preserves durable invocation provenance while leaving legacy records unidentified', () => {
  const base = {
    nodeId: 'check',
    nodeRunId: 'receipt',
    workflowRef: 'child@1',
    action: 'readCheck',
    title: 'Synthetic',
    state: 'UNKNOWN',
    createdAt: 1,
    errorCode: ''
  };
  const result = trajectorySchema.parse({
    name: 'Fixture',
    counts: { passed: 0, failed: 0, incomplete: 2 },
    deliveries: [],
    checks: [
      { ...base, invocationId: 'a'.repeat(32), parentInvocationId: 'b'.repeat(32), executionScopeId: 'child:one' },
      { ...base, nodeRunId: 'legacy' }
    ]
  });
  expect(result.checks[0]).toMatchObject({
    invocationId: 'a'.repeat(32),
    parentInvocationId: 'b'.repeat(32),
    executionScopeId: 'child:one'
  });
  expect(result.checks[1]).not.toHaveProperty('invocationId');
});
