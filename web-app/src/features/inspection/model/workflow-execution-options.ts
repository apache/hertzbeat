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

/** Materialize the former first-start budget once, before editing individual node timeouts. */
export function migrateWorkflowExecutionBudget(canvas: WorkflowJSON) {
  const node = canvas.nodes.find(node => node.type === 'login' || node.type === 'openPage');
  const data = (node?.data ?? {}) as Record<string, unknown>;
  if (node && !Object.hasOwn(data, 'runTimeoutMs'))
    node.data = { ...data, runTimeoutMs: Number(data.timeoutMs) || 30000 };
}

export function workflowExecutionOptions(canvas: WorkflowJSON) {
  const node = canvas.nodes.find(node => node.type === 'login' || node.type === 'openPage');
  const start = (node ?? canvas.nodes.find(item => item.type === 'start'))?.data as Record<string, unknown> | undefined;
  const timeout =
    start && Object.hasOwn(start, 'runTimeoutMs')
      ? start.runTimeoutMs
      : Number(node ? start?.timeoutMs : undefined) || 30000;
  if (typeof timeout !== 'number' || !Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 3600000)
    throw new Error('INVALID_RUN_TIMEOUT');
  return { start, timeout };
}
