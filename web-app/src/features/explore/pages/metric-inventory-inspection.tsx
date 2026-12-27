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

import { useState } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { MetricInventoryCardinality } from './metric-inventory-cardinality';
import { MetricInventoryReferences } from './metric-inventory-references';
import { MetricInventoryDetails } from '../components/metric-inventory-details';
import { useMetricLabelSuggestions } from '../controller/use-metric-label-suggestions';
import type { MetricExploreQuery } from '../model/explore-query';
import type { InventoryItem } from '../model/metric-inventory-columns';

type Props = {
  item: InventoryItem;
  query: MetricExploreQuery;
  window: ExactTimeWindow | undefined;
  manageTags?: (() => void) | undefined;
  close: () => void;
  select: () => void;
};

export function MetricInventoryInspection({ item, query, window, close, select, manageTags }: Props) {
  const { t } = useTranslation();
  const [tag, setTag] = useState('');
  const metric = { ...query, query: item.metricName };
  const tags = { ...metric, metricFilter: undefined, operationName: undefined };
  const keys = useMetricLabelSuggestions(tags, window);
  const selected = keys.items.includes(tag) ? tag : keys.items[0];
  const values = useMetricLabelSuggestions(selected ? tags : undefined, window, selected);
  return (
    <MetricInventoryDetails
      item={item}
      keys={keys}
      values={values}
      tag={selected}
      setTag={setTag}
      close={close}
      select={select}
    >
      {manageTags && (
        <Button size="small" onClick={manageTags}>
          {t('explore.tagPolicy.title')}
        </Button>
      )}
      {window && <MetricInventoryCardinality query={metric} window={window} />}
      <MetricInventoryReferences query={tags} window={window} />
    </MetricInventoryDetails>
  );
}
