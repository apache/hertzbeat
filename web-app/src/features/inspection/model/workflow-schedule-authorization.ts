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
type WorkflowSchedulePreview = {
  required: boolean;
  fingerprint: string;
  workflowRef: string;
  configVersion: number;
  profiles: { revisionId: string; name: string; model: string; connectionId: string; connectionLabel: string }[];
};
export type WorkflowScheduleAuthorizationInput = {
  name: string;
  workflowRef: string;
  intervalMs: number;
  timeoutMs: number;
  preview: WorkflowSchedulePreview;
};
export type WorkflowScheduleAuthorizationView = {
  input: WorkflowScheduleAuthorizationInput | undefined;
  checked: boolean;
  select: (checked: boolean) => void;
  confirm: () => void;
  cancel: () => void;
};

export function scheduleAuthorizationError(code: string) {
  if (code === 'CHATGPT_REAUTH_REQUIRED') return 'inspection.schedule.authorization.reauthenticate';
  if (code === 'CHATGPT_SCHEDULE_AUTHORIZATION_REVOKED') return 'inspection.schedule.authorization.revoked';
  if (code === 'CHATGPT_SCHEDULE_AUTHORIZATION_INVALID') return 'inspection.schedule.authorization.stale';
  if (code === 'CHATGPT_SCHEDULE_AUTHORIZATION_REQUIRED') return 'inspection.schedule.authorization.required';
  if (code === 'CHATGPT_SCHEDULE_AUTHORIZATION_STALE' || code === 'SCHEDULE_VERSION_CONFLICT')
    return 'inspection.schedule.authorization.stale';
  return 'inspection.schedule.authorization.unavailable';
}
