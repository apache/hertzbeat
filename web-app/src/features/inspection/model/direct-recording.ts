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
import { basicReadySelector, missingPageReadiness } from './workflow-readiness';
import type { AuthoringDraft, AuthoringTransaction } from './authoring';
import { hasRecordedUrlParameters } from './browser-actions';
import { isNavigationPath, privateNavigationRoute } from './navigation-path';

export type DirectRecordingView = {
  open: boolean;
  practice?: boolean;
  show: () => void;
  close: () => void;
  pending: boolean;
  error: string;
  url: string;
  target: string;
  setTarget: (value: string) => void;
  collector: string;
  setCollector: (value: string) => void;
  executors: {
    data?: { collectorIdentity: string; ready: boolean; reasonCode?: string | null | undefined }[] | undefined;
    isError: boolean;
    isFetching: boolean;
  };
  refreshExecutors: () => Promise<void>;
  retained: boolean;
  invalid: boolean;
  start: () => Promise<void>;
};

/**
 * The canonical absolute http(s) entry URL without credentials, or undefined.
 * Public business suffixes must survive URL parsing verbatim on an eligible host and path.
 */
export function directRecordingTargetUrl(target: string): string | undefined {
  let input: string;
  let url: URL;
  try {
    input = target.trim();
    url = new URL(input);
  } catch {
    return undefined;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048)
    return undefined;
  const suffix = url.href.slice(url.origin.length + url.pathname.length);
  if (!suffix) return hasRecordedUrlParameters(url.href) ? undefined : url.href;
  // URL parsing strips embedded tabs and newlines. Validate the original spelling before sending the href.
  return suffix === input.slice(input.search(/[?#]/)) &&
    !privateNavigationRoute.test(url.hostname + url.pathname) &&
    isNavigationPath(url.pathname + suffix)
    ? url.href
    : undefined;
}

export function prepareDirectRecording(
  current: AuthoringDraft,
  target: string,
  fallbackName: string,
  freshTemplate = false
): AuthoringTransaction {
  const targetUrl = directRecordingTargetUrl(target);
  if (!targetUrl) throw new Error('inspection.recorder.direct.invalidTarget');
  const after = structuredClone(current);
  const opens = after.canvas.nodes.filter(node => node.type === 'openPage');
  if (opens.length !== 1) throw new Error('inspection.recorder.direct.ambiguousSource');
  opens[0]!.data = { ...(opens[0]!.data as Record<string, unknown> | undefined), targetUrl };
  const ready = freshTemplate && missingPageReadiness(after.canvas);
  if (ready) ready.data = { ...(ready.data as Record<string, unknown> | undefined), readySelector: basicReadySelector };
  after.name = current.name.trim() || fallbackName;
  return { before: structuredClone(current), after };
}

export function directRecordingTarget(draft: AuthoringDraft) {
  const data = draft.canvas.nodes.find(node => node.type === 'openPage')?.data as Record<string, unknown> | undefined;
  return typeof data?.targetUrl === 'string' ? data.targetUrl : '';
}

export function directRecordingExecutorReady(executors: DirectRecordingView['executors'], collector: string) {
  return (
    !executors.isFetching &&
    !executors.isError &&
    Boolean(executors.data?.some(value => value.ready && value.collectorIdentity === collector))
  );
}
