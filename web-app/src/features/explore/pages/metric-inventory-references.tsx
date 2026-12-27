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

import { Button } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricExploreQuery } from '../model/explore-query';
import { MetricInventorySource } from './metric-inventory-source';
import { MetricInventoryUsage } from './metric-inventory-usage';

export function MetricInventoryReferences({
  query,
  window
}: {
  query: MetricExploreQuery;
  window: ExactTimeWindow | undefined;
}) {
  const { t } = useTranslation();
  const [assets, setAssets] = useState(false);
  const [source, setSource] = useState(false);
  return (
    <>
      {query.source !== 'self' && query.query && (
        <section>
          <Button size="small" aria-expanded={assets} onClick={() => setAssets(!assets)}>
            {t('explore.metricUsage.assets')}
          </Button>
          {assets && <MetricInventoryUsage metric={query.query} />}
        </section>
      )}
      <section>
        <Button size="small" aria-expanded={source} onClick={() => setSource(!source)}>
          {t('explore.metricUsage.source')}
        </Button>
        {source && <MetricInventorySource query={query} window={window} />}
      </section>
    </>
  );
}
