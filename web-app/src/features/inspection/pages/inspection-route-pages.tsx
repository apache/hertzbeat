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

import { generatePath, Navigate, useParams } from 'react-router-dom';
import { inspectionRoutePaths } from '@/shared/navigation/app-paths';
import { InspectionDetailPage } from './inspection-detail-page';
import { InspectionRunDetailPage } from './inspection-run-detail-page';
import { WorkflowEditorPage } from './workflow-editor-page';
import { WorkflowDetailPage } from './workflow-detail-page';
import { WorkflowRunPage } from './workflow-run-page';
const legacy = (id?: string): id is string => !!id && /^[1-9][0-9]*$/.test(id);
export function InspectionEditorRoute() {
  const { inspectionId } = useParams();
  return legacy(inspectionId) ? (
    <Navigate to={generatePath(inspectionRoutePaths.detail, { inspectionId })} replace />
  ) : (
    <WorkflowEditorPage />
  );
}
export function InspectionDetailRoute() {
  const { inspectionId } = useParams();
  return legacy(inspectionId) ? <InspectionDetailPage /> : <WorkflowDetailPage />;
}
export function InspectionRunRoute() {
  const { inspectionId } = useParams();
  return legacy(inspectionId) ? <InspectionRunDetailPage /> : <WorkflowRunPage />;
}
