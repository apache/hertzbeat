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
import { Fragment, useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { inventoryColumns, inventoryValue, type InventoryItem } from '../model/metric-inventory-columns';
import type { MetricLabelSuggestions } from '../model/explore-metric-inventory';
import styles from './metric-inventory-table.module.css';

type Tags = {
  keys: MetricLabelSuggestions;
  values: MetricLabelSuggestions;
  tag: string | undefined;
  setTag: (name: string) => void;
};
type Props = Tags & { item: InventoryItem; close: () => void; select: () => void; children?: ReactNode };

export function MetricInventoryDetails({ item, close, select, children, ...tags }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const available = item.metadata?.state === 'available';
  const storedName = inventoryValue(item, 'originalName');
  const ambiguous = item.originalNameAmbiguous ?? storedName === 'mixed';
  const original = ambiguous ? null : storedName;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    heading.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <aside className={styles.details} aria-labelledby={id}>
      <h3 id={id} ref={heading} tabIndex={-1}>
        {original || item.metricName}
      </h3>
      <Button onClick={select}>{t('explore.metricInventory.useMetric')}</Button>
      <Button type="text" onClick={close}>
        {t('explore.metricInventory.closeDetails')}
      </Button>
      {!available && <p>{t('explore.metricComposition.metadataUnavailable')}</p>}
      <dl>
        {original && original !== item.metricName && (
          <>
            <dt>{t('explore.metricInventory.types.queryName')}</dt>
            <dd>{item.metricName}</dd>
          </>
        )}
        <MetricInventoryTypeDetails item={item} />
        {inventoryColumns
          .filter(
            field =>
              field !== 'metricName' &&
              !(field === 'originalName' && original) &&
              !(field === 'temporality' && item.typeInfo)
          )
          .map(field => (
            <Fragment key={field}>
              <dt>{t('explore.metricInventory.fields.' + field)}</dt>
              <dd>
                {field === 'originalName' && ambiguous
                  ? t('explore.metricInventory.types.mixedNames')
                  : (inventoryValue(item, field) ?? t(missingField(item, field)))}
              </dd>
            </Fragment>
          ))}
      </dl>
      <MetricInventoryTags {...tags} />
      {children}
    </aside>
  );
}

function MetricInventoryTypeDetails({ item }: { item: InventoryItem }) {
  const { t } = useTranslation();
  const type = item.typeInfo;
  const submission = type?.submissionType ?? 'unknown';
  const shape = type?.queryValueType ?? 'unknown';
  const value = (name: string) => t('explore.metricInventory.types.values.' + name);
  return (
    <>
      <dt>{t('explore.metricInventory.types.submission')}</dt>
      <dd>
        {value(submission)}
        {type && type.basis !== 'unknown' && <> ({t('explore.metricInventory.types.basis.' + type.basis)})</>}
        {submission === 'gauge' && <div>{t('explore.metricInventory.types.setOrigin')}</div>}
        {shape === 'histogram' && submission !== 'distribution' && (
          <div>{t('explore.metricInventory.types.distributionOrigin')}</div>
        )}
      </dd>
      {type && (
        <>
          <dt>{t('explore.metricInventory.fields.temporality')}</dt>
          <dd>{value(type.temporality)}</dd>
        </>
      )}
      <dt>{t('explore.metricInventory.types.queryValue')}</dt>
      <dd>{value(shape)}</dd>
    </>
  );
}

function missingField(item: InventoryItem, field: string) {
  if (field === 'lastQueriedAt' && item.activity) return 'explore.metricInventory.noRecordedQuery';
  if (
    item.metadata?.state !== 'available' ||
    field.endsWith('At') ||
    field === 'sampleUnit' ||
    field === 'originalName'
  ) {
    return 'explore.metricInventory.unknown';
  }
  return 'explore.metricInventory.undeclared';
}

function reportedGaugeInterval(tag: string | undefined, data: MetricLabelSuggestions) {
  if (tag !== 'hertzbeat_metric_submission' || data.state !== 'ready' || data.truncated || data.items.length !== 1)
    return undefined;
  const interval = /^gauge\/([1-9][0-9]{0,4})$/u.exec(data.items[0]!);
  const seconds = Number(interval?.[1]);
  return seconds <= 86_400 ? seconds : undefined;
}

function MetricInventoryTags({ keys, values, tag, setTag }: Tags) {
  const { t } = useTranslation();
  const seconds = reportedGaugeInterval(tag, values);
  return (
    <section aria-label={t('explore.metricInventory.tags')}>
      <h4>{t('explore.metricInventory.tags')}</h4>
      <TagStatus data={keys} />
      {tag && (
        <>
          <select aria-label={t('explore.metricInventory.tagKey')} value={tag} onChange={e => setTag(e.target.value)}>
            {keys.items.map(key => (
              <option key={key}>{key}</option>
            ))}
          </select>
          <TagStatus data={values} />
          {seconds !== undefined && <p>{t('explore.metricInventory.reportedGaugeInterval', { seconds })}</p>}
          {values.state === 'ready' && (
            <ul>
              {values.items.map(value => (
                <li key={value}>{value}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function TagStatus({ data }: { data: MetricLabelSuggestions }) {
  const { t } = useTranslation();
  if (data.state === 'ready') {
    if (!data.items.length) return <p>{t('explore.metricInventory.noTags')}</p>;
    if (data.truncated) return <p>{t('explore.metricInventory.tagsLimited', { count: data.items.length })}</p>;
    return null;
  }
  if (data.state === 'loading') return <p role="status">{t('explore.metricInventory.tagsLoading')}</p>;
  if (data.state === 'permission') return <p>{t('common.permission.roleRequiredDescription')}</p>;
  return <p>{t('explore.metricInventory.tagsUnavailable')}</p>;
}
