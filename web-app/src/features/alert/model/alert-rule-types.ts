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

import type { RemotePageState } from '@/shared/remote-state';
import type { PagedCollection } from '@/shared/pagination';

export const alertRuleTypes = [
  'realtime_metric',
  'periodic_metric',
  'realtime_log',
  'periodic_log',
  'periodic_trace'
] as const;

export type AlertRuleKind = 'realtime' | 'periodic';
export type AlertRuleDataType = 'metric' | 'log' | 'trace';
export type AlertRuleType = (typeof alertRuleTypes)[number];
export type AlertRuleDatasource = 'promql' | 'sql' | 'metric_window' | 'log_window';
export type AlertRuleDatasourceStatus = {
  hasPromqlExecutor: boolean;
  availableExecutors?: string[] | undefined;
  promqlExecutors?: string[] | undefined;
  metricWindowProviders?: string[] | undefined;
  hasSqlExecutor: boolean;
};
export type AlertRuleDatasourceState =
  { kind: 'loading' | 'unavailable' | 'error' } | { kind: 'ready'; status: AlertRuleDatasourceStatus };

export type AlertRule = {
  id: number;
  name: string;
  type: AlertRuleType | null;
  datasource: AlertRuleDatasource | null;
  expr: string | null;
  period: number | null;
  times: number | null;
  labels: Record<string, string> | null;
  annotations: Record<string, string> | null;
  template: string | null;
  enable: boolean;
  creator?: string | null;
  modifier?: string | null;
  gmtCreate?: string | null;
  gmtUpdate?: string | null;
};

export type AlertRulePage = PagedCollection<AlertRule>;

export type AlertRuleListState = RemotePageState<AlertRule, 'unavailable' | 'error'>;
export type AlertRuleFailureKind = 'missing' | 'permission' | 'unavailable' | 'error';
export type AlertRuleWriteFailureKind = 'permission' | 'validation' | 'unavailable' | 'error';
export type AlertRuleWriteOutcome = 'rejected' | 'uncertain';

export class AlertRuleContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AlertRuleContractError';
  }
}

export class AlertRuleMissingError extends Error {
  constructor() {
    super('Alert Rule detail is missing');
    this.name = 'AlertRuleMissingError';
  }
}

/** Stable source evidence that keeps transport details outside controllers. */
export class AlertRuleRequestFailure extends Error {
  constructor(
    readonly kind: AlertRuleFailureKind,
    readonly writeOutcome: AlertRuleWriteOutcome
  ) {
    super('Alert Rule request failed');
    this.name = 'AlertRuleRequestFailure';
  }
}

export class AlertRuleWriteRequestFailure extends Error {
  constructor(
    readonly kind: AlertRuleWriteFailureKind,
    readonly writeOutcome: AlertRuleWriteOutcome
  ) {
    super('Alert Rule write failed');
    this.name = 'AlertRuleWriteRequestFailure';
  }
}

export function alertRuleFailureKind(error: unknown): AlertRuleFailureKind {
  if (error instanceof AlertRuleMissingError) return 'missing';
  if (error instanceof AlertRuleWriteRequestFailure) {
    return error.kind === 'validation' ? 'error' : error.kind;
  }
  return error instanceof AlertRuleRequestFailure ? error.kind : 'error';
}

/** Unknown write outcomes must continue through canonical read proof. */
export function alertRuleWriteOutcome(error: unknown): AlertRuleWriteOutcome {
  if (error instanceof AlertRuleContractError) return 'rejected';
  if (error instanceof AlertRuleWriteRequestFailure) return error.writeOutcome;
  return error instanceof AlertRuleRequestFailure ? error.writeOutcome : 'uncertain';
}

/** Canonicalizes selected IDs before they become batch-write evidence. */
export function normalizeAlertRuleIds(ids: readonly number[]) {
  if (ids.length === 0 || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw new AlertRuleContractError('Alert Rule ids are invalid');
  }
  return [...new Set(ids)].sort((left, right) => left - right);
}

export function isAlertRuleStrategySupported(
  status: AlertRuleDatasourceStatus,
  kind: AlertRuleKind,
  dataType: AlertRuleDataType
) {
  if (kind === 'realtime') return dataType !== 'trace';
  return dataType === 'metric' ? status.hasPromqlExecutor : status.hasSqlExecutor;
}

export function firstSupportedPeriodicDataType(status: AlertRuleDatasourceStatus): AlertRuleDataType | null {
  if (status.hasPromqlExecutor) return 'metric';
  return status.hasSqlExecutor ? 'log' : null;
}
