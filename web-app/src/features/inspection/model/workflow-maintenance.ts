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
export type DeletionPreview = {
  id: string;
  name: string;
  runs: number;
  versions: number;
  checkpoints: number;
  scheduleEnabled: boolean;
  token: string;
};
export type DeletionJob = {
  id: string;
  kind: string;
  runIds: string[];
  checkpointIds: string[];
  state: 'PREPARED' | 'FILES_PENDING' | 'DONE';
};
export type PublishedRevision = {
  reference: string;
  version: number;
  name: string;
  createdAt: number;
  retired: boolean;
};
export const HISTORY_PAGE_SIZE = 20;
export function canDeleteRun(run: { status: string; processCleaned: boolean }) {
  return run.processCleaned && ['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'UNKNOWN'].includes(run.status);
}
