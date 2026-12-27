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

import { CloseOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';
import type { TFunction } from 'i18next';

import type { ExploreQuery, ExploreQueryPatch } from '../model/explore-model';
import { queryActiveFilters } from '../model/explore-active-filters';
import { default as filterStyles, default as styles } from './explore-active-filters.module.css';

type Props = {
  editingScope?: Pick<ExploreQuery, 'serviceName' | 'environment'> | undefined;
  query: ExploreQuery;
  t: TFunction;
  updateQuery: (changes: ExploreQueryPatch) => void;
  removeFilter: (key: keyof ExploreQueryPatch) => boolean;
  removeFilters?: (keys: (keyof ExploreQueryPatch)[]) => void;
};

export function ExploreActiveFilters({ query, t, updateQuery, removeFilter, removeFilters, editingScope }: Props) {
  const { signalFilters, filters: applied } = queryActiveFilters(query, t);
  const filters = applied.filter(
    ({ key }) => !editingScope || (key !== 'serviceName' && key !== 'environment') || query[key] !== editingScope[key]
  );
  const predicateKeys = signalFilters.filter(filter => !filter.locked).map(filter => filter.key);
  if (!filters.length) return null;
  return (
    <div className={styles.activeFilters} aria-label={t('explore.activeFilters')}>
      <span className={filterStyles.label}>{t('explore.appliedFilters')}</span>
      {filters.map(filter => (
        <Tag key={filter.key}>
          {filter.label}
          {!filter.locked && (
            <button
              type="button"
              data-log-group-selection-clear={filter.key === 'logGroupSelection' || undefined}
              className={filterStyles.remove}
              aria-label={t('explore.removeAppliedFilter', { filter: filter.label })}
              onClick={() => {
                if (!removeFilter(filter.key)) updateQuery({ [filter.key]: undefined });
              }}
            >
              <CloseOutlined aria-hidden="true" />
            </button>
          )}
        </Tag>
      ))}
      {removeFilters && predicateKeys.length > 0 && (
        <Button type="text" size="small" htmlType="button" onClick={() => removeFilters(predicateKeys)}>
          {t('explore.clearFilters')}
        </Button>
      )}
    </div>
  );
}
