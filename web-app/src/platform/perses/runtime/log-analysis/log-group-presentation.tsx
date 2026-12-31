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

import { lazy, Suspense, useMemo } from 'react';
import type { TFunction } from 'i18next';
import type { LogAnalysisResult, LogAnalysisState } from '../../logs/log-analysis';
import type { GroupActions } from './log-grouping-display';
import { frequencyTree } from './log-frequency-tree';

import { LogFrequencyTable } from './log-frequency-table';

const LogFrequencyChart = lazy(async () => ({ default: (await import('./log-frequency-chart')).LogFrequencyChart }));

type Props = GroupActions & {
  data: LogAnalysisResult;
  representation: LogAnalysisState['representation'];
  t: TFunction;
};
export function LogGroupPresentation({ data, representation, t, ...actions }: Props) {
  const tree = useMemo(() => frequencyTree(data, t), [data, t]);
  const chart = representation === 'pie' || representation === 'treemap';
  return (
    <div>
      {chart && <p>{t('explore.logAnalysis.frequencyCaption', { count: data.matchingTotal })}</p>}
      {chart && (
        <Suspense fallback={<p role="status">{t('explore.logAnalysis.loading')}</p>}>
          <LogFrequencyChart mode={representation} tree={tree} total={data.matchingTotal} t={t} {...actions} />
        </Suspense>
      )}
      <LogFrequencyTable
        nodes={representation === 'pie' ? tree.leaves : tree.roots}
        data={data}
        pie={representation === 'pie'}
        t={t}
        {...actions}
      />
    </div>
  );
}
