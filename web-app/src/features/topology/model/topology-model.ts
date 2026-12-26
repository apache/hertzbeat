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

import { normalizeInvestigationTimeZone, type ExactTimeWindow } from '@/shared/query-context';
import { hasExactTimeWindowFields, parseExactTimeWindow, writeExactTimeWindow } from '@/shared/time';

import { entityRelationTopologySource, serviceCallSource } from './topology-service-source';
import {
  changedTopologyServiceScope,
  omitUndefinedFields,
  parseTopologyServiceScope,
  type TopologyServiceScope
} from './topology-service-scope';

import { readMapDisplay, mapDisplayFields, writeMapDisplay } from './service-map-query';
import { serviceMapFacetKeys, type ServiceMapDisplay } from '@/shared/navigation/service-map-panel';
export type TopologyQuery = Omit<ServiceMapDisplay, 'direction'> & {
  direction?: string;
  after?: string;
  timeZone?: string;
  focusEntityId?: number;
  depth: 1 | 2;
  environment?: string;
  sourceKind?: string;
  window?: ExactTimeWindow;
  relationType?: string;
  hideInternal?: boolean;
  pageIndex?: number;
  pageSize?: number;
};

export type TopologyFailure = { kind: 'permission' | 'unavailable' | 'contract' | 'error' };
export type TopologyRouteSelection =
  { kind: 'none' } | { kind: 'node'; nodeId: string } | { kind: 'edge'; edgeId: string };
type ScopeField = Exclude<keyof TopologyQuery, 'depth' | 'pageIndex' | 'pageSize' | 'timeZone'>;
export type TopologyScopePatch = { [K in ScopeField]?: TopologyQuery[K] | undefined } & {
  depth?: TopologyQuery['depth'];
};

const JAVA_INTEGER_MAX = 2_147_483_647;
export const topologyDepthValues = [1, 2] as const;
export const topologyPageSizes = [25, 50, 100] as const;
export { entityRelationTopologySource, serviceCallSource };
const topologyDefaultPageSize = topologyPageSizes[0];
const topologySelectionIdLimit = 512;

export function parseTopologyQuery(params: URLSearchParams): TopologyQuery {
  const focusEntityId = readInteger(params, 'focusEntityId', 1, Number.MAX_SAFE_INTEGER);
  const depth = readInteger(params, 'depth', 1, 2) ?? 1;
  const environment = readFilter(params, 'environment');
  const sourceKind = readFilter(params, 'sourceKind');
  const display = sourceKind === serviceCallSource ? readMapDisplay(params) : {};
  if (!display) throw new TopologyContractError();
  const relationType = readFilter(params, 'relationType');
  const hideInternal = readBoolean(params, 'hideInternal');
  const pageIndex = readInteger(params, 'pageIndex', 0, JAVA_INTEGER_MAX);
  const pageSize = readInteger(params, 'pageSize', 1, 200);
  const serviceScope = parseTopologyServiceScope(params);
  const centerNodeId = serviceScope.centerService && readSelectionId(params, 'centerNodeId');
  const after = readFilter(params, 'after');
  const timeZone = normalizeInvestigationTimeZone(params.get('timeZone'));
  validateTopologyQuery(params, serviceScope.direction, after, timeZone);
  const window = parseTopologyWindow(params);
  return {
    depth: depth as 1 | 2,
    ...omitUndefinedFields<Omit<TopologyQuery, 'depth' | keyof TopologyServiceScope>>({
      after,
      centerNodeId,
      environment,
      focusEntityId,
      hideInternal,
      pageIndex,
      pageSize,
      relationType,
      sourceKind,
      timeZone,
      window
    }),
    ...display,
    ...serviceScope
  };
}

function validateTopologyQuery(
  params: URLSearchParams,
  direction: string | undefined,
  after: string | undefined,
  timeZone: string | undefined
) {
  if (direction && !['both', 'upstream', 'downstream'].includes(direction)) throw new TopologyContractError();
  if (after && !/^[0-9a-f-]{36}\.[dp][0-9a-f]{64}$/u.test(after)) throw new TopologyContractError();
  if (params.has('timeZone') && !timeZone) throw new TopologyContractError();
}

function parseTopologyWindow(params: URLSearchParams) {
  const window = parseExactTimeWindow(params);
  if (hasExactTimeWindowFields(params) && !window) throw new TopologyContractError();
  return window;
}

/** The two topology endpoints have different backend defaults for an omitted filter. */
export function topologyDefaultHideInternal(sourceKind: string | undefined) {
  return sourceKind === serviceCallSource;
}

export function writeTopologyQuery(query: TopologyQuery) {
  const params = new URLSearchParams();
  writeInteger(params, 'focusEntityId', query.focusEntityId, 1, Number.MAX_SAFE_INTEGER);
  writeInteger(params, 'depth', query.depth, 1, 2);
  writeFilter(params, 'environment', query.environment);
  writeFilter(params, 'sourceKind', query.sourceKind);
  const next = query.window ? writeExactTimeWindow(params, query.window) : params;
  writeFilter(next, 'centerService', query.centerService);
  if (query.centerService && query.centerNodeId) next.set('centerNodeId', validSelectionId(query.centerNodeId));
  if (query.centerService && query.centerNamespace !== undefined) next.set('centerNamespace', query.centerNamespace);
  if (query.centerService) writeFilter(next, 'direction', query.direction);
  if (query.sourceKind === serviceCallSource && !writeMapDisplay(next, query)) throw new TopologyContractError();
  writeFilter(next, 'after', query.after);
  writeFilter(next, 'timeZone', query.timeZone);
  writeFilter(next, 'relationType', query.relationType);
  if (query.hideInternal !== undefined) {
    if (typeof query.hideInternal !== 'boolean') throw new TopologyContractError();
    next.set('hideInternal', String(query.hideInternal));
  }
  writeInteger(next, 'pageIndex', query.pageIndex, 0, JAVA_INTEGER_MAX);
  writeInteger(next, 'pageSize', query.pageSize, 1, 200);
  return next;
}

export function parseTopologySelection(params: URLSearchParams): TopologyRouteSelection {
  const nodeId = readSelectionId(params, 'nodeId');
  const edgeId = readSelectionId(params, 'edgeId');
  if (nodeId && edgeId) throw new TopologyContractError();
  if (nodeId) return { kind: 'node', nodeId };
  if (edgeId) return { kind: 'edge', edgeId };
  return { kind: 'none' };
}

export function writeTopologySelection(params: URLSearchParams, selection: TopologyRouteSelection) {
  const next = new URLSearchParams(params);
  next.delete('nodeId');
  next.delete('edgeId');
  if (selection.kind === 'node') next.set('nodeId', validSelectionId(selection.nodeId));
  if (selection.kind === 'edge') next.set('edgeId', validSelectionId(selection.edgeId));
  return next;
}

export function changeTopologyScope(query: TopologyQuery, patch: TopologyScopePatch): TopologyQuery {
  const next = { ...query, ...patch };
  const serviceScope = changedTopologyServiceScope(next, patch);
  return {
    depth: next.depth,
    ...serviceScope,
    ...(next.sourceKind === serviceCallSource && mapDisplayFields(next)),
    ...(patch.after && { after: patch.after }),
    ...omitUndefinedFields<Omit<TopologyQuery, 'depth' | 'pageIndex' | keyof TopologyServiceScope>>({
      environment: next.environment,
      focusEntityId: next.focusEntityId,
      hideInternal: next.hideInternal,
      pageSize: next.pageSize,
      relationType: next.relationType,
      sourceKind: next.sourceKind,
      timeZone: next.timeZone,
      window: next.window
    }),
    pageIndex: 0
  };
}

function catalogSource(source?: string) {
  return source === serviceCallSource || source === entityRelationTopologySource ? source : undefined;
}

export function hasTopologyScopeRestrictions(query: TopologyQuery) {
  return (
    query.focusEntityId !== undefined ||
    query.environment !== undefined ||
    query.sourceKind !== catalogSource(query.sourceKind) ||
    query.relationType !== undefined ||
    Boolean(query.centerService || query.search || query.after) ||
    serviceMapFacetKeys.some(key => query[key] !== undefined) ||
    (query.hideInternal === true && !topologyDefaultHideInternal(query.sourceKind))
  );
}

export function clearTopologyScopePatch(source?: string): TopologyScopePatch {
  return {
    focusEntityId: undefined,
    environment: undefined,
    sourceKind: catalogSource(source),
    relationType: undefined,
    hideInternal: undefined,
    centerService: undefined,
    centerNodeId: undefined,
    centerNamespace: undefined,
    direction: undefined,
    after: undefined,
    search: undefined,
    ...Object.fromEntries(serviceMapFacetKeys.map(field => [field, undefined]))
  };
}

export function changeTopologyPage(query: TopologyQuery, pageIndex: number, pageSize: number): TopologyQuery {
  return { ...query, pageIndex, pageSize };
}

export function withTopologyPageDefaults(query: TopologyQuery): TopologyQuery {
  return {
    ...query,
    pageIndex: query.pageIndex ?? 0,
    pageSize: query.pageSize ?? topologyDefaultPageSize
  };
}

export class TopologyContractError extends Error {
  constructor() {
    super('Topology contract is invalid');
    this.name = 'TopologyContractError';
  }
}

function readInteger(params: URLSearchParams, field: string, minimum: number, maximum: number) {
  const value = params.get(field);
  if (value === null) return undefined;
  if (!/^\d+$/u.test(value)) throw new TopologyContractError();
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new TopologyContractError();
  return parsed;
}

function readBoolean(params: URLSearchParams, field: string) {
  const value = params.get(field);
  if (value === null) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new TopologyContractError();
}

function readFilter(params: URLSearchParams, field: string) {
  return params.get(field)?.trim() || undefined;
}

function readSelectionId(params: URLSearchParams, field: string) {
  const value = params.get(field);
  return value === null ? undefined : validSelectionId(value);
}

function validSelectionId(value: string) {
  const normalized = value.trim();
  if (!normalized || normalized.length > topologySelectionIdLimit || hasControlCharacter(normalized)) {
    throw new TopologyContractError();
  }
  return normalized;
}

export function hasControlCharacter(value: string) {
  return [...value].some(character => {
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || code === 127;
  });
}

function writeInteger(
  params: URLSearchParams,
  field: string,
  value: number | undefined,
  minimum: number,
  maximum: number
) {
  if (value === undefined) return;
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new TopologyContractError();
  params.set(field, String(value));
}

function writeFilter(params: URLSearchParams, field: string, value: string | undefined) {
  const normalized = value?.trim();
  if (normalized) params.set(field, normalized);
}
