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
import type { ReactNode } from 'react';
import type { SupportedLocale } from '@/core/i18n/locale';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { supportedLocales } from '@/core/i18n/locale';

import { hasRecordingImport, type RecordingDraft } from './recording-workspace';

export type RenderPracticeAccount = (locale: SupportedLocale, enabled: boolean) => ReactNode;
export const practiceOrigin = 'http://practice.hertzbeat.invalid';

export function practiceEntryUrl(language?: string) {
  const tag = language?.replaceAll('_', '-').toLowerCase();
  const locale = supportedLocales.find(value => value.toLowerCase() === tag) ?? 'en-US';
  return practiceOrigin + '/' + locale.toLowerCase() + '/';
}

export function practiceDraftLocale(draft?: RecordingDraft, canvas = draft?.content.canvas) {
  const target = draft?.content.recording.direct?.targetUrl;
  if (!target || !canvas) return;
  const locale = supportedLocales.find(value => target === practiceEntryUrl(value));
  if (!locale) return;
  const opens = canvas.nodes.filter(node => node.type === 'openPage');
  const fields = opens[0]?.data as { targetUrl?: unknown } | undefined;
  return opens.length === 1 && fields?.targetUrl === target ? locale : undefined;
}

export function practiceEditorStage(candidate: RecordingDraft | undefined, canvas: WorkflowJSON) {
  if (!candidate || !practiceDraftLocale(candidate) || !practiceDraftLocale(candidate, canvas)) return;
  const recording = candidate.content.recording;
  if (recording.phase !== 'imported') return 'pending';
  if (hasRecordingImport(recording, canvas)) return 'imported';
}
