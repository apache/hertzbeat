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

import type { ExactTimeWindow } from '@/shared/query-context';
import type { LogTransactionState } from './explore-log-transactions';
import type { LogTransactionsResult, LogTransactionDetailResult } from './explore-log-transactions-result';
import type { LogFilterFailureReason, LogSyntaxDiagnostic } from './explore-log-filter-failure';
type LogTransactionLoad<T> = {
  state:
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'permission'
    | 'unavailable'
    | 'interval_too_small'
    | 'invalid_filter'
    | 'invalid'
    | 'history_only';
  data: T | undefined;
  invalidFilterReason: LogFilterFailureReason | undefined;
  invalidBoundary?: 'startQuery' | 'endQuery' | undefined;
  syntaxDiagnostic: LogSyntaxDiagnostic | undefined;
  retry: () => void;
};
export type LogTransactionsView = LogTransactionLoad<LogTransactionsResult> & {
  owner: string;
  config: LogTransactionState | undefined;
  window: ExactTimeWindow | undefined;
};
export type LogTransactionDetailView = LogTransactionLoad<LogTransactionDetailResult>;
