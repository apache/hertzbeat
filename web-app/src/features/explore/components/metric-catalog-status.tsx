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
import type { TFunction } from 'i18next';
import { catalogCountMessage, type MetricInventoryViewModel } from '../model/explore-metric-inventory';
import styles from './explore-metric-catalog.module.css';

export function CatalogStatus({ model, t }: { model: MetricInventoryViewModel; t: TFunction }) {
  if (model.state === 'loading') return <p className={styles.status}>{t('exploreMetric.catalogLoading')}</p>;
  if (model.state === 'error' || model.state === 'permission')
    return (
      <div className={styles.status}>
        <p>
          {t(
            model.state === 'permission'
              ? 'common.permission.roleRequiredDescription'
              : 'exploreMetric.catalogUnavailable'
          )}
        </p>
        <Button onClick={model.retry}>{t('common.retry')}</Button>
      </div>
    );
  if (model.state === 'ready' && model.data?.items.length && !model.data.truncated) return null;
  return (
    <div className={styles.status}>
      <p>{catalogCountMessage(model, t)}</p>
      {model.search && !model.data?.items.length && (
        <Button size="small" onClick={() => model.setSearch('')}>
          {t('explore.novice.clearSearch')}
        </Button>
      )}
    </div>
  );
}
