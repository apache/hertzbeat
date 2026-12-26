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

import { lazy, Suspense, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { useExplorePageController } from '../controller/use-explore-page-controller';
import { ExploreLogPatternWorkspace } from './explore-log-pattern-workspace';
import { ExploreLogCalculatedWorkspace } from './explore-log-calculated-workspace';

const TransactionResults = lazy(async () => ({
  default: (await import('./log-transaction-results')).TransactionResults
}));

export function ExploreLogTransactionWorkspace({
  controller,
  t,
  children
}: {
  controller: ReturnType<typeof useExplorePageController>;
  t: TFunction;
  children: ReactNode;
}) {
  if (controller.query.signal !== 'logs') return children;
  return (
    <AppliedLogGrouping controller={controller} t={t}>
      {children}
    </AppliedLogGrouping>
  );
}

function AppliedLogGrouping({
  controller,
  t,
  children
}: {
  controller: ReturnType<typeof useExplorePageController>;
  t: TFunction;
  children: ReactNode;
}) {
  const { query, result, transactions } = controller;
  if (query.signal !== 'logs') return children;
  if (transactions?.active)
    return (
      <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
        <TransactionResults load={transactions} query={query} t={t} />
      </Suspense>
    );
  if (
    !['patterns', 'calculated'].includes(query.logAggregation ?? '') ||
    !['ready', 'empty'].includes(result.kind) ||
    !('signal' in result)
  )
    return children;
  if (result.signal !== 'logs') return children;
  if (query.logAggregation === 'calculated')
    return <ExploreLogCalculatedWorkspace query={query} window={result.window} revision={result.revision} t={t} />;
  return <ExploreLogPatternWorkspace query={query} window={result.window} revision={result.revision} t={t} />;
}
