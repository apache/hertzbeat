/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { PROTOCOL_VERSION } from './protocol.mjs';
import { targetPolicyFailures } from './target-policy-codes.mjs';

/** Only identity and observed counters cross the interrupted-worker boundary. */
export function terminationResult(run, progress, reportStatus, screenshot, reason = 'RUNTIME_CANCELLED') {
  const lastStep = progress.steps?.at(-1);
  // Cleanup can retire the origin policy before the process deadline fires.
  if (reason === 'RUNTIME_TIMEOUT' && lastStep?.status === 'FAILED' && targetPolicyFailures.includes(lastStep.failureKind)) {
    reason = lastStep.failureKind;
  }
  const timedOut = reason === 'RUNTIME_TIMEOUT';
  const authorization = targetPolicyFailures.includes(reason);
  return {
    protocolVersion: PROTOCOL_VERSION, runId: run.runId, taskId: run.task.id,
    configRevision: run.configRevision, status: 'FAILED', failureKind: authorization ? reason : timedOut ? 'RUNTIME_TIMEOUT' : 'RUNTIME_CANCELLED',
    stage: authorization ? 'STEP' : timedOut ? 'TIMEOUT' : 'CANCELLED', durationMs: Math.max(0, Date.now() - progress.started),
    executionMode: progress.executionMode,
    modelRequestsUsed: progress.modelRequestsUsed, modelRequestBudget: 0,
    screenshot, artifactStatus: screenshot ? 'PARTIAL' : 'MISSING',
    reportStatus, cleanupStatus: 'PARTIAL', steps: (progress.steps ?? []).map(step => step.status === 'RUNNING'
      ? { ...step, status: 'CANCELLED', failureKind: 'RUNTIME_CANCELLED', durationMs: Math.max(0, Date.now() - step.evidence.startedAt) } : step),
  };
}
