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
export type ReportStep = {
  index: number;
  type: string;
  instruction: string;
  status: string;
  durationMs?: number | undefined;
  errorCode: string;
  observed: string;
};
export type ReportEntry = {
  nodeId: string;
  nodeRunId: string;
  workflowRef: string;
  invocationId?: string | undefined;
  parentInvocationId?: string | undefined;
  executionScopeId?: string | undefined;
  action: string;
  title: string;
  titleKey?: string | undefined;
  state: string;
  createdAt: number;
  durationMs?: number | undefined;
  outcome?: string | undefined;
  target?: string | undefined;
  expected?: string | undefined;
  observed?: string | undefined;
  text?: string | undefined;
  errorCode: string;
  screenshotRef?: string | undefined;
  executionMode?: string | undefined;
  cleanupStatus?: string | undefined;
  reportStatus?: string | undefined;
  artifactStatus?: string | undefined;
  stage?: string | undefined;
  modelRequestsUsed?: number | null | undefined;
  steps?: ReportStep[] | undefined;
};
export type ReportData = {
  name: string;
  counts: { passed: number; failed: number; incomplete: number };
  checks: ReportEntry[];
  deliveries: ReportEntry[];
};
