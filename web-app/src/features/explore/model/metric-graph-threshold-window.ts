/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { HERTZBEAT_QUERY_LIMITS } from '@/platform/perses';
import { maximumGraphWindow, type GraphWindowRead } from './metric-graph-window';

type ThresholdSource = {
  provider: string | undefined;
  expression: string | undefined;
  source?: 'self';
  windowRead?: GraphWindowRead | undefined;
  step: number;
};

const grouping = /^(?:sum|avg|min|max|count) by \([\w, ]+\) \((.+)\)$/su;
const selector = /\{(?:[^{}"\\]|"(?:[^"\\]|\\.)*")*\}/gu;
const matcher = /([A-Za-z_]\w*)(=~|!~|!=|=)"((?:[^"\\]|\\.)*)"/gu;

// The console can emit 16 tag alternatives for each of its two operation labels.
const maximumSelectors = 32;

function sourceIdentity(branch: string) {
  let workspace: string | undefined;
  let metric: string | undefined;
  for (const [, key, op, value] of branch.matchAll(matcher)) {
    if (op === '=' && key === 'hertzbeat_workspace_id') workspace = value;
    if (op === '=' && key === '__name__') metric = value;
  }
  return workspace && metric ? JSON.stringify([workspace, metric]) : undefined;
}

function ordinaryScalar(expression: string) {
  const body = grouping.exec(expression)?.[1];
  if (!body) return false;
  const identities = new Set<string | undefined>();
  // Replace complete selectors before checking the operators. Quoted filter values can contain braces or " or ".
  const terms = body
    .replace(selector, branch => {
      identities.add(sourceIdentity(branch));
      return '@';
    })
    .split(' or ');
  return (
    terms.length <= maximumSelectors &&
    identities.size === 1 &&
    !identities.has(undefined) &&
    terms.every(term => /^\(*@\)*$/u.test(term))
  );
}

export function maximumThresholdSeconds(output: ThresholdSource) {
  const current = maximumGraphWindow(output.windowRead);
  if (
    output.windowRead ||
    output.source ||
    output.provider !== 'Greptime-promql' ||
    !output.expression ||
    !ordinaryScalar(output.expression)
  )
    return current;
  const extended = Math.min(730 * 3600, (HERTZBEAT_QUERY_LIMITS.metricPointsPerSeries - 1) * output.step);
  return Math.max(current, extended);
}

export function validThresholdSeconds(output: ThresholdSource, seconds: number) {
  return (
    Number.isInteger(seconds) && seconds >= Math.max(60, output.step) && seconds <= maximumThresholdSeconds(output)
  );
}
