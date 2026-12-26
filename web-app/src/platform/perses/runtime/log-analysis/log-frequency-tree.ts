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

import type { TFunction } from 'i18next';
import type { LogAnalysisGroup, LogAnalysisResult } from '../../logs/log-analysis';
import { prefixId } from '../../logs/log-analysis-hierarchy';
import { groupIdentity } from '../../logs/log-grouping';
import { groupValueLabel, logAnalysisGroupLabel } from './log-grouping-display';

export type FrequencyNode = {
  id: string;
  name: string;
  path: string;
  count: number;
  group?: LogAnalysisGroup;
  children: FrequencyNode[];
};
function remainder(id: string, count: number, t: TFunction): FrequencyNode {
  const name = t('explore.logAnalysis.unshown');
  return { id: 'other:' + id, name, path: name, count, children: [] };
}
function balance(nodes: FrequencyNode[], total: number, id: string, t: TFunction) {
  const rest = total - nodes.reduce((sum, node) => sum + node.count, 0);
  if (rest > 0) nodes.push(remainder(id, rest, t));
}
export function frequencyTree(data: LogAnalysisResult, t: TFunction) {
  const roots: FrequencyNode[] = [];
  const byId = frequencyNodes(data.groups, t);
  const leaves: FrequencyNode[] = [];
  const depth = data.view === 'hierarchy' ? data.grouping!.dimensions.length : 1;
  for (const node of byId.values()) {
    const keys = node.group.keys;
    const parent = keys && keys.length > 1 ? byId.get(prefixId(keys.slice(0, -1))) : undefined;
    (parent?.children ?? roots).push(node);
    if (nodeDepth(node) === depth) leaves.push(node);
  }
  for (const node of byId.values()) {
    if (nodeDepth(node) < depth) balance(node.children, node.count, node.id, t);
  }
  balance(roots, data.matchingTotal, '', t);
  balance(leaves, data.matchingTotal, '', t);
  return { roots, leaves, byId };
}
export const logFrequencyPercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2 });

function frequencyNodes(groups: LogAnalysisGroup[], t: TFunction) {
  const byId = new Map<string, FrequencyNode & { group: LogAnalysisGroup }>();
  for (const group of groups) {
    const key = group.keys?.at(-1);
    const id = group.keys ? prefixId(group.keys) : groupIdentity(group);
    const node = {
      id,
      name: groupValueLabel(key ?? group, t),
      path: logAnalysisGroupLabel(group, t),
      group,
      count: group.count,
      children: []
    };
    byId.set(id, node);
  }
  return byId;
}

function nodeDepth(node: FrequencyNode) {
  return node.group?.keys?.length ?? 1;
}
