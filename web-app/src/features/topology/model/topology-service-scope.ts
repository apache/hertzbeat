/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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

import { serviceCallSource } from './topology-service-source';

export type TopologyServiceScope = {
  centerService?: string;
  centerNamespace?: string;
  direction?: string;
};

export function omitUndefinedFields<T extends object>(fields: { [K in keyof T]?: T[K] | undefined }): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
}

export function parseTopologyServiceScope(params: URLSearchParams): TopologyServiceScope {
  const centerService = readFilter(params, 'centerService');
  if (!centerService) return {};
  const direction = readFilter(params, 'direction');
  const centerNamespace = params.get('centerNamespace');
  return {
    centerService,
    ...(centerNamespace !== null ? { centerNamespace } : {}),
    ...(direction ? { direction } : {})
  };
}

export function changedTopologyServiceScope(
  query: {
    sourceKind?: string | undefined;
    centerService?: string | undefined;
    centerNamespace?: string | undefined;
    direction?: string | undefined;
    centerNodeId?: string | undefined;
  },
  patch: object
): TopologyServiceScope & { centerNodeId?: string } {
  if (query.sourceKind !== serviceCallSource || !query.centerService) return {};
  const retainNode =
    'centerNodeId' in patch || !['centerService', 'centerNamespace', 'environment'].some(key => key in patch);
  return {
    ...(retainNode && query.centerNodeId && { centerNodeId: query.centerNodeId }),
    centerService: query.centerService,
    ...(query.centerNamespace !== undefined ? { centerNamespace: query.centerNamespace } : {}),
    ...(query.direction ? { direction: query.direction } : {})
  };
}

function readFilter(params: URLSearchParams, field: string) {
  return params.get(field)?.trim() || undefined;
}
