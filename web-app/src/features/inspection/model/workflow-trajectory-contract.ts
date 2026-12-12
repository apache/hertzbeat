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
import {
  reportEntryTechnicalDetail,
  reportStepTechnicalDetail,
  type ReportData,
  type ReportEntry,
  type ReportStep
} from './workflow-report-contract';

export type LoginNetworkEvidence = {
  reason: string;
  method: string;
  resourceType: string;
  outcome: 'BLOCKED_RESOURCE' | 'BLOCKED_LOGIN';
  origin?: string | undefined;
  navigation?: boolean | undefined;
  firstBlockedAt?: number | undefined;
  phase?: string | undefined;
};
type LoginEvidence = {
  startedAt: number;
  captureDurationMs?: number | undefined;
  challenge: string;
  screenshotStatus: string;
  screenshotRef?: string | undefined;
  network?: LoginNetworkEvidence | undefined;
  controls: {
    role: string;
    ref: string;
    type: string;
    rect?: { x: number; y: number; width: number; height: number } | null | undefined;
  }[];
};
export type TrajectoryEntry = Omit<ReportEntry, 'steps'> & {
  steps?: (ReportStep & { evidence?: LoginEvidence | undefined })[] | undefined;
};
export type TrajectoryData = Omit<ReportData, 'checks' | 'deliveries'> & {
  checks: TrajectoryEntry[];
  deliveries: TrajectoryEntry[];
};
export function trajectoryTechnicalDetail(entry: TrajectoryEntry): Record<string, unknown> {
  const projected = reportEntryTechnicalDetail(entry);
  if (entry.steps) {
    projected.steps = entry.steps.map(step => ({
      ...reportStepTechnicalDetail(step),
      ...(step.evidence ? { evidence: step.evidence } : {})
    }));
  }
  return projected;
}
