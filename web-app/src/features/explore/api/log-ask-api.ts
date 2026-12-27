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

import { apiMessagePost } from '@/core/http/api-message';
import { logAskResponse } from '../model/log-ask';

export async function generateLogProposal(scope: Record<string, string>, question: string, signal: AbortSignal) {
  const result = logAskResponse.parse(
    await apiMessagePost('/api/logs/query-proposal?source=external', { scope, question }, { signal })
  );
  if (
    result.state === 'ready_with_time' &&
    (result.window.end !== Number(scope.end) || result.window.start < Number(scope.start))
  ) {
    throw new Error('Log proposal exceeds the requested window');
  }
  return result;
}
