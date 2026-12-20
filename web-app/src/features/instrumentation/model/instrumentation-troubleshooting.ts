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

import { sourceInstruction } from './instrumentation-instructions';
import { SIGNALS, type DetectionResponse, type RenderResponse, type Signal } from './instrumentation-v2-contract';

export const causes = ['producer', 'network', 'credentials', 'scope', 'storage'] as const;
export type Cause = (typeof causes)[number];

export function relatedIssue(response?: DetectionResponse, error?: boolean): Cause {
  if (error) return 'storage';
  for (const signal of SIGNALS) {
    switch (response?.signals[signal].errorCode) {
      case 'authentication_failed':
        return 'credentials';
      case 'storage_unavailable':
      case 'storage_query_failed':
        return 'storage';
      case 'collector_unavailable':
        return 'network';
      case 'invalid_context':
        return 'scope';
    }
  }
  return 'producer';
}

export function pendingSignals(guide: RenderResponse, response?: DetectionResponse) {
  return SIGNALS.filter(signal => {
    if (!response) return guide.signals[signal] !== 'unsupported';
    const status = response.signals[signal].status;
    return status !== 'unsupported' && status !== 'received';
  });
}

const sampleFileInputs = ['vector', 'fluentBit', 'fluentd'];

export function sourceHint(source: string, mode?: string) {
  if (source === 'cpp' && mode && mode !== 'sample') return 'cppProject';
  if ((source === 'php' || source === 'laravel') && (mode === 'fpm' || mode === 'apache')) return 'phpWeb';
  if (mode === 'merge' && [...sampleFileInputs, 'collector', 'syslog'].includes(source)) return source + 'Merge';
  return source;
}

export function signalHint(recipeId: string, signal: Signal, mode?: string) {
  const source = sourceInstruction(recipeId);
  if (signal === 'metrics' && source === 'scrape') return 'scrape';
  if (signal !== 'logs') return signal;
  if (source === 'java' || source === 'spring') return 'javaLogs';
  if (source === 'file' || source === 'nginx' || (mode !== 'merge' && sampleFileInputs.includes(source)))
    return 'fileLogs';
  if (['dotnet', 'go', 'django', 'flask', 'generic'].includes(source)) return 'applicationLogs';
  return signal;
}
