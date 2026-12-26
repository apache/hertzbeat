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
import { MetricCardinalityResults } from '../components/metric-cardinality-results';
import { useMetricCardinality } from '../controller/use-metric-cardinality';
import type { MetricExploreQuery } from '../model/explore-query';

type Props = { query: MetricExploreQuery; window: ExactTimeWindow };

export function MetricInventoryCardinality(props: Props) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <section>
      <Button size="small" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('explore.metricCardinality.title')}
      </Button>
      {open && <MetricCardinalityRead {...props} />}
    </section>
  );
}

function MetricCardinalityRead({ query, window }: Props) {
  const read = useMetricCardinality(query, window);
  const { t } = useTranslation();
  if (read.buckets) return <MetricCardinalityResults buckets={read.buckets} timeZone={query.timeZone ?? 'UTC'} />;
  return (
    <>
      <p role={read.message === 'common.loading' ? 'status' : 'alert'}>{t(read.message)}</p>
      {read.retry && (
        <button type="button" onClick={() => void read.retry()}>
          {t('common.retry')}
        </button>
      )}
    </>
  );
}
