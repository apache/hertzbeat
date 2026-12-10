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

import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';

import {
  loadInspectionPlan as loadPlan,
  loadInspectionPlanRun as loadPlanRun,
  loadInspectionPlanRuns as loadPlanRuns,
  loadInspectionPlanScreenshot as loadPlanScreenshot
} from '../api/plan-api';
import { inspectionQueryKeys } from '../model/inspection-query-keys';

export function useInspectionDetailController() {
  const { inspectionId = '' } = useParams();
  const id = /^[1-9]\d*$/.test(inspectionId) ? Number(inspectionId) : 0;
  const task = useQuery({
    queryKey: inspectionQueryKeys.task(id),
    queryFn: ({ signal }) => loadPlan(id, signal),
    enabled: id > 0
  });
  const runs = useQuery({
    queryKey: inspectionQueryKeys.runs(id),
    queryFn: ({ signal }) => loadPlanRuns(id, signal),
    enabled: id > 0
  });
  return { task, runs };
}

export function useInspectionRunController() {
  const { inspectionId = '', runId = '' } = useParams();
  const monitorId = /^[1-9]\d*$/.test(inspectionId) ? Number(inspectionId) : 0;
  const task = useQuery({
    queryKey: inspectionQueryKeys.task(monitorId),
    queryFn: ({ signal }) => loadPlan(monitorId, signal),
    enabled: monitorId > 0
  });
  const run = useQuery({
    queryKey: inspectionQueryKeys.run(monitorId, runId),
    queryFn: ({ signal }) => loadPlanRun(monitorId, runId, signal),
    enabled: monitorId > 0 && /^[a-f0-9-]{36}$/i.test(runId)
  });
  const screenshot = useQuery({
    queryKey: inspectionQueryKeys.screenshot(monitorId, runId),
    queryFn: ({ signal }) => loadPlanScreenshot(monitorId, run.data!.id, signal),
    enabled: monitorId > 0 && Boolean(run.data?.screenshotRunId && run.data.artifactStatus === 'COMPLETE')
  });
  return { task, run, screenshot };
}
