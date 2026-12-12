/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
const timeout = () => Object.assign(new Error('recorded_replay_timeout'), { code: 'RUNTIME_TIMEOUT' });

/** Keep screenshot and result delivery inside the existing request deadline. */
export function replayBudget(timeoutMs, started, now = Date.now) {
  const deadline = started + timeoutMs;
  const actionDeadline = deadline - Math.min(3000, Math.floor(timeoutMs / 2));
  return {
    action() {
      const remaining = Math.floor(actionDeadline - now());
      if (remaining <= 0) throw timeout();
      return remaining;
    },
    capture: () => Math.max(0, Math.min(2000, Math.floor(deadline - now() - 100))),
  };
}

export async function replayWithBudget(replay, page, step, target, budget) {
  try { return await replay(page, step, target, budget.action()); }
  catch (error) {
    if (error?.name === 'TimeoutError' || error?.message === 'semantic_action_timeout') throw timeout();
    throw error;
  }
}
