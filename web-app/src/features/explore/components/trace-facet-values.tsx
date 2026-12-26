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

import { CheckOutlined, SearchOutlined } from '@ant-design/icons';
import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import type { TraceFacet } from '../model/explore-trace-analytics';
import { ExploreTraceHelp } from './explore-trace-help';
import styles from './explore-trace-facets.module.css';

function TraceFacetValues({
  values,
  action,
  enabled
}: {
  values: NonNullable<TraceFacet['data']>['values'];
  action: (value: string) => { disabled: boolean; selected: boolean; run: () => void };
  enabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ul className={styles.values}>
      {values.map(item => {
        const control = action(item.value);
        const disabled = control.disabled || !enabled;
        const reason = disabled ? t('explore.logFacets.unavailableAction') : undefined;
        return (
          <li key={item.value}>
            <span
              tabIndex={disabled ? 0 : undefined}
              role={disabled ? 'group' : undefined}
              aria-description={reason}
              title={reason}
            >
              <button
                type="button"
                className={styles.row}
                aria-label={t(
                  control.selected ? 'exploreTrace.facets.removeValue' : 'exploreTrace.facets.toggleValue',
                  {
                    value: item.value || t('exploreTrace.analytics.emptyValue')
                  }
                )}
                aria-pressed={control.selected}
                disabled={disabled}
                onClick={control.run}
              >
                <span className={styles.mark} aria-hidden>
                  {control.selected && <CheckOutlined />}
                </span>
                <span className={styles.value} title={item.value}>
                  {item.value || t('exploreTrace.analytics.emptyValue')}
                </span>
                <span className={styles.count}>{item.count.toLocaleString()}</span>
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function TraceFacetDetails({
  data,
  population,
  search,
  setSearch,
  action,
  enabled
}: {
  data: NonNullable<TraceFacet['data']>;
  population: TraceFacet['population'];
  search: string;
  setSearch: (value: string) => void;
  action: (value: string) => { disabled: boolean; selected: boolean; run: () => void };
  enabled: boolean;
}) {
  const { t } = useTranslation();
  const matchingValues = data.values.filter(item => item.value.toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <div className={styles.countRow}>
        <span>
          {t(`exploreTrace.analytics.${population}`)} · {data.totalCount.toLocaleString()}
        </span>
        {data.membership === 'multiple' && (
          <ExploreTraceHelp labelKey="exploreTrace.layout.countHelp">
            <p>{t('exploreTrace.analytics.membership')}</p>
          </ExploreTraceHelp>
        )}
      </div>
      {data.values.length > 0 && (
        <>
          <Input
            allowClear
            onPressEnter={event => event.preventDefault()}
            prefix={<SearchOutlined aria-hidden />}
            placeholder={t('exploreTrace.searchBar.findValues')}
            aria-label={t('exploreTrace.analytics.search')}
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          <TraceFacetValues values={matchingValues} action={action} enabled={enabled} />
        </>
      )}
      {!matchingValues.length && <p role="status">{t('exploreTrace.searchBar.noValues')}</p>}
      {data.missingCount > 0 && <p>{t('exploreTrace.analytics.missing', { count: data.missingCount })}</p>}
      {data.truncated && <p>{t('exploreTrace.analytics.topValues')}</p>}
    </>
  );
}
