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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { ordinaryInputTarget, type BrowserOperation } from './browser-actions';
import type { RecordedStep } from './browser-actions';

/** The initial workflow target is independent of step-provided provenance. Ambiguity fails closed. */
export function recordingCanvasOrigin(canvas: WorkflowJSON): string | undefined {
  const opens = canvas.nodes.filter(node => node.type === 'openPage');
  if (opens.length !== 1) return undefined;
  const target = (opens[0]!.data as { targetUrl?: unknown } | undefined)?.targetUrl;
  return recordingHttpOrigin(target);
}

export function recordingHttpOrigin(target: unknown): string | undefined {
  if (typeof target !== 'string' || !target.trim()) return undefined;
  try {
    const url = new URL(target);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Explicit profile adds only initial-origin ordinary actions; protected drafts and legacy semantics remain unchanged. */
export function recordingHasDraftOnlySteps(
  steps: readonly RecordedStep[],
  originAware = false,
  initialOrigin?: string,
  profile?: string
) {
  const origin = recordingHttpOrigin(initialOrigin);
  return steps.some(step => (originAware && !step.sourceOrigin) || !recordedStepSupported(step, origin, profile));
}

function recordedStepSupported(step: RecordedStep, origin: string | undefined, profile: string | undefined) {
  if (!step.sourceOrigin) return true;
  if (step.type === 'navigate' || step.type === 'scroll') return true;
  if (!origin || step.sourceOrigin !== origin) return false;
  if (step.type === 'select') return true;
  if (profile !== 'authorized-site-v1') return false;
  return ordinaryRecordedStepSupported(step, origin);
}

function ordinaryRecordedStepSupported(step: RecordedStep, origin: string) {
  if (step.type === 'drag') return step.locator.frames === undefined;
  if (step.type === 'check') return true;
  if (step.type === 'input') return ordinaryInputTarget(step.target) && ordinaryInputTarget(step.locator.name);
  if (step.type !== 'tap' || !step.locator) return false;
  return sameOriginTap(step, origin);
}

function sameOriginTap(step: Extract<RecordedStep, { type: 'tap' }>, origin: string) {
  if (!step.navigation) return true;
  try {
    return (
      new URL(step.navigation, origin).origin === origin && (!step.navigationOrigin || step.navigationOrigin === origin)
    );
  } catch {
    return false;
  }
}

export type ReplayProfile = 'authorized-site-v1' | 'strict';
export function recordingCanvasProfile(canvas: WorkflowJSON): 'authorized-site-v1' | undefined {
  const opens = canvas.nodes.filter(node => node.type === 'openPage');
  return opens.length === 1 && (opens[0]!.data as { replayProfile?: unknown })?.replayProfile === 'authorized-site-v1'
    ? 'authorized-site-v1'
    : undefined;
}
export function withRecordingProfile(canvas: WorkflowJSON, profile: ReplayProfile): WorkflowJSON {
  if (canvas.nodes.filter(node => node.type === 'openPage').length !== 1)
    throw new Error('inspection.recorder.draftOnly');
  return {
    ...canvas,
    nodes: canvas.nodes.map(node => {
      if (node.type !== 'openPage') return node;
      const data = { ...node.data } as Record<string, unknown>;
      if (profile === 'strict') delete data.replayProfile;
      else data.replayProfile = profile;
      return { ...node, data };
    })
  };
}

export function browserReplayParameters(value: unknown): { replayProfile?: 'authorized-site-v1' } {
  if (value === undefined) return {};
  if (value !== 'authorized-site-v1') throw new Error('inspection.recorder.draftOnly');
  return { replayProfile: value };
}

/** Preview only: execution still validates the compiled operation schema. */
export function recordingCanvasPreview(
  canvas: WorkflowJSON
): { type: string; target: string; value?: string | undefined }[] {
  return canvas.nodes
    .filter(node => node.type === 'stepGroup')
    .flatMap(node => {
      const data = node.data as { operations?: BrowserOperation[] } | undefined;
      return Array.isArray(data?.operations)
        ? data.operations.map(operation => ({
            type: operation.kind,
            target: operation.target,
            value: operation.value
          }))
        : [];
    });
}
