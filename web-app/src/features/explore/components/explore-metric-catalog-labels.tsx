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

import { TagOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import type { MetricLabelSuggestions } from '../model/explore-metric-inventory';
import { ExploreGroupToggle, ExploreFacetLabel } from './explore-group-toggle';
import styles from './explore-metric-catalog.module.css';

export type MetricCatalogLabelProps = {
  labelKeys?: MetricLabelSuggestions | undefined;
  groupBy?: string | undefined;
  onGroupBy?: ((label: string) => void) | undefined;
};

export function MetricCatalogLabels({ labelKeys, groupBy, onGroupBy, t }: MetricCatalogLabelProps & { t: TFunction }) {
  const [open, setOpen] = useState(true);
  if (!onGroupBy || !labelKeys || labelKeys.state === 'idle') return null;
  const title = t('exploreMetric.groupBy');
  const ready = labelKeys.state === 'ready';
  const labels = ready ? [...new Set(labelKeys.items)] : [];
  if (ready && !labels.length) return null;
  return (
    <section aria-label={title} className={styles.grouping}>
      <ExploreGroupToggle open={open} onToggle={() => setOpen(!open)}>
        {title}
      </ExploreGroupToggle>
      <DisclosureContent open={open}>
        {ready ? (
          <div className={styles.groups}>
            {labels.map(label => (
              <Button
                key={label}
                type="text"
                block
                className={styles.group ?? ''}
                aria-pressed={groupBy === label}
                icon={<TagOutlined aria-hidden />}
                onClick={() => onGroupBy(label)}
              >
                <ExploreFacetLabel>{label}</ExploreFacetLabel>
              </Button>
            ))}
          </div>
        ) : (
          <p role="status" className={styles.status}>
            {t(`explore.metricComposition.discovery.${labelKeys.state}`)}
          </p>
        )}
        {ready && labelKeys.truncated && (
          <p className={styles.status}>{t('explore.metricComposition.discovery.truncated')}</p>
        )}
      </DisclosureContent>
    </section>
  );
}
