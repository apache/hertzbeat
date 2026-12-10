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
import { applySchedule, loadSchedule, previewScheduleAuthorization } from '../api/schedule-api';
import type { WorkflowScheduleAuthorizationInput } from '../model/workflow-schedule-authorization';
type ScheduleInput = {
  workflowRef: string;
  enabled: boolean;
  intervalMs: number;
  inputsJson: string;
  timeoutMs: number;
};
type Confirm = (input: WorkflowScheduleAuthorizationInput) => Promise<boolean>;
export async function applyWorkflowSchedule(
  id: string,
  name: string,
  input: ScheduleInput,
  isCurrent: () => boolean,
  confirm?: Confirm
) {
  const frozen = structuredClone(input);
  requireCurrentSchedule(isCurrent);
  const previous = await loadSchedule(id);
  requireCurrentSchedule(isCurrent);
  const write = { ...frozen, expectedVersion: previous.configuration.version };
  if (!write.enabled) return applySchedule(id, write);
  const preview = await previewScheduleAuthorization(id, {
    workflowRef: write.workflowRef,
    expectedVersion: write.expectedVersion,
    intervalMs: write.intervalMs,
    inputsJson: write.inputsJson,
    timeoutMs: write.timeoutMs
  });
  requireCurrentSchedule(isCurrent);
  if (preview.workflowRef !== write.workflowRef || preview.configVersion !== write.expectedVersion + 1)
    throw new Error('CHATGPT_SCHEDULE_AUTHORIZATION_STALE');
  if (!preview.required) return applySchedule(id, write);
  if (!confirm) throw new Error('CHATGPT_SCHEDULE_AUTHORIZATION_REQUIRED');
  const accepted = await confirm({
    name,
    workflowRef: write.workflowRef,
    intervalMs: write.intervalMs,
    timeoutMs: write.timeoutMs,
    preview
  });
  requireCurrentSchedule(isCurrent);
  if (!accepted) return undefined;
  return applySchedule(id, {
    ...write,
    chatgptAuthorizationConfirmed: true,
    chatgptAuthorizationFingerprint: preview.fingerprint
  });
}
function requireCurrentSchedule(isCurrent: () => boolean) {
  if (!isCurrent()) throw new Error('CHATGPT_SCHEDULE_AUTHORIZATION_STALE');
}
