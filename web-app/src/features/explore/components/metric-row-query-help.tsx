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

import { Button, Tooltip } from 'antd';
import { QuestionCircleOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { MetricQueryRow } from '@/platform/perses';

export function MetricRowHints({ row }: { row: MetricQueryRow }) {
  const { t } = useTranslation();
  const keys = [
    row.nestedRollup ? 'exploreMetric.nestedRollupHint' : row.rollup ? 'exploreMetric.rollupHint' : undefined,
    row.temporalAggregation && row.temporalAggregation !== 'raw' ? 'exploreMetric.temporalWindowHint' : undefined,
    row.aggregation === 'count' ? 'exploreMetric.countSeriesHint' : undefined
  ].filter((key): key is string => Boolean(key));
  if (!keys.length) return null;
  return (
    <Tooltip title={keys.map(key => t(key)).join(' ')} trigger={['hover', 'focus']}>
      <Button type="text" aria-label={t('explore.metricComposition.queryHelp')} icon={<QuestionCircleOutlined />} />
    </Tooltip>
  );
}
