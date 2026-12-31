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

import { useRef, useState, type ReactNode } from 'react';
import type { InputRef } from 'antd';
import { useTranslation } from 'react-i18next';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import type { TraceFacet, TraceFacetField, TraceLoad } from '../model/explore-trace-analytics';
import styles from './explore-trace-facets.module.css';
import { TraceAnalyticsState, TraceCoverage } from './explore-trace-analytics-state';
import { ExploreGroupToggle } from './explore-group-toggle';
import { Button } from 'antd';
import { ArrowUpOutlined } from '@ant-design/icons';
import { TraceFacetDetails } from './trace-facet-values';
import type { TFunction } from 'i18next';
import { TraceFacetMenu, type TraceFacetView, type TraceRailField } from './trace-facet-menu';
import { TraceFacetFinder } from './trace-facet-finder';
type Props = {
  controls?: ReactNode;
  display?: TraceFacetView | undefined;
  queryShortcuts?: boolean;
  load: TraceLoad<TraceFacet>;
  sharedCoverage?: boolean | undefined;
  field: TraceFacetField;
  onFieldChange: (field: TraceFacetField) => void;
  retry: () => void;
  action: (value: string) => { disabled: boolean; selected: boolean; run: () => void };
};
export function ExploreTraceFacets(props: Props) {
  const { load, field, onFieldChange, retry, action, controls, queryShortcuts } = props;
  const { t } = useTranslation(),
    [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const finder = useTraceFacetFinder();
  const { fields, quickFields } = matchingFields(finder.search, finder.hidden, Boolean(queryShortcuts), t);
  const menu = (key: TraceRailField, label: string) => (
    <TraceFacetMenu field={key} label={label} display={props.display} hide={() => finder.hide(key)} />
  );
  const result = ['permission', 'idle'].includes(load.state) ? undefined : load.data,
    data = result?.state === 'ready' && result.data?.field === field ? result.data : null;
  return (
    <section className={styles.facets} aria-label={t('explore.logFacets.title')}>
      <h3 className={styles.facetHeading}>{t('explore.logFacets.title')}</h3>
      <TraceFacetFinder {...finder} />
      {finder.search.trim() && !fields.length && !quickFields.length && (
        <p role="status">{t('exploreTrace.searchBar.noFields')}</p>
      )}
      {quickFields.map(item => (
        <div key={item.key} className={styles.field}>
          <FilterShortcut target={item.target} label={item.label} />
          {menu(item.key, item.label)}
        </div>
      ))}
      {fields.map(key => (
        <div key={key} className={styles.field}>
          <ExploreGroupToggle
            open={field === key && !collapsed}
            onToggle={() => {
              if (key !== field) setSearch('');
              setCollapsed(key === field && !collapsed);
              if (key !== field) onFieldChange(key);
            }}
          >
            {t(`exploreTrace.analytics.fields.${key}`)}
          </ExploreGroupToggle>
          {menu(key, t(`exploreTrace.analytics.fields.${key}`))}
          <DisclosureContent className={styles.details} open={field === key && !collapsed} measureContent>
            <div className={styles.fieldBody}>
              {field === key && controls}
              {field === key && <TraceAnalyticsState load={load} retry={retry} />}
              {!props.sharedCoverage && field === key && result && <TraceCoverage coverage={result.coverage} />}
              {result && data?.field === key && (
                <TraceFacetDetails
                  {...{ data, search, setSearch, action }}
                  population={result.population}
                  enabled={field === key && load.state === 'ready'}
                />
              )}
            </div>
          </DisclosureContent>
        </div>
      ))}
    </section>
  );
}

function matchingFields(search: string, hidden: TraceRailField[], includeQueryFields: boolean, t: TFunction) {
  const needle = search.trim().toLocaleLowerCase();
  const quickFields = (
    [
      { key: 'duration', target: 'explore-min-duration', label: t('exploreTrace.resultTools.spanHeading.duration') },
      { key: 'httpStatus', target: 'explore-trace-status', label: t('exploreTrace.resultTools.httpStatus') }
    ] as const
  ).filter(item => includeQueryFields && !hidden.includes(item.key) && matchesField(item.key, item.label, needle));
  const fields = (['serviceName', 'operationName', 'environment'] as const).filter(
    key => !hidden.includes(key) && matchesField(key, t(`exploreTrace.analytics.fields.${key}`), needle)
  );
  return { fields, quickFields };
}

function matchesField(key: string, label: string, needle: string) {
  return [key, label].some(text => text.toLocaleLowerCase().includes(needle));
}

function useTraceFacetFinder() {
  const inputRef = useRef<InputRef>(null);
  const [search, setSearch] = useState('');
  const [hidden, setHidden] = useState<TraceRailField[]>([]);
  const hide = (field: TraceRailField) => {
    setHidden(current => [...current, field]);
    inputRef.current?.focus();
  };
  const restore = () => {
    setHidden([]);
    inputRef.current?.focus();
  };
  return { search, setSearch, hidden, hide, restore, inputRef };
}

function FilterShortcut({ target, label }: { target: string; label: string }) {
  return (
    <Button
      type="text"
      className={styles.shortcut ?? ''}
      icon={<ArrowUpOutlined aria-hidden />}
      aria-controls={target}
      onClick={event =>
        event.currentTarget
          .closest('form')
          ?.querySelector<HTMLElement>('#' + target)
          ?.focus()
      }
    >
      {label}
    </Button>
  );
}
