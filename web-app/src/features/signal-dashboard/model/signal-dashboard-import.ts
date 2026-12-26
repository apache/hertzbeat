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

import { hertzBeatDashboardProblem } from '@/platform/perses';

const dashboardImportUploadLimit = 256 * 1024;
type ImportIssueCode =
  | 'fileType'
  | 'fileSize'
  | 'read'
  | 'syntax'
  | 'structure'
  | 'field'
  | 'layout'
  | 'references'
  | 'documentSize'
  | 'submit';
export type DashboardImportIssue = { code: ImportIssueCode; path?: string };

export class DashboardImportFileError extends Error {
  constructor(readonly code: 'fileType' | 'fileSize') {
    super(code === 'fileSize' ? 'Dashboard upload is too large' : 'Dashboard upload must be a JSON file');
  }
}

/** Upload whitespace is separate from the document's compact storage limit. */
export async function readDashboardImportFile(file: Pick<File, 'name' | 'size' | 'text'>): Promise<string> {
  if (!file.name.toLowerCase().endsWith('.json')) throw new DashboardImportFileError('fileType');
  if (file.size > dashboardImportUploadLimit) throw new DashboardImportFileError('fileSize');
  const text = await file.text();
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function validateDashboardImport(text: string): DashboardImportIssue | null {
  if (text.length > dashboardImportUploadLimit || new TextEncoder().encode(text).length > dashboardImportUploadLimit)
    return { code: 'fileSize' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { code: 'syntax' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { code: 'structure' };
  return hertzBeatDashboardProblem(value);
}
