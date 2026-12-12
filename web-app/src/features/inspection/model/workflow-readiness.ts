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

export const readinessFields = ['readyText', 'readySelector', 'readyRequestPath'] as const;
export const basicReadySelector = 'body';

export function hasPageReadiness(data: Record<string, unknown>) {
  return readinessFields.some(key => typeof data[key] === 'string' && data[key].trim());
}
export function missingPageReadiness(canvas: WorkflowJSON) {
  return canvas.nodes.find(
    node => node.type === 'pageReady' && !hasPageReadiness((node.data ?? {}) as Record<string, unknown>)
  );
}
export function validateWorkflowReadiness(canvas: WorkflowJSON) {
  if (missingPageReadiness(canvas)) throw new Error('BROWSER_READINESS_REQUIRED');
}
