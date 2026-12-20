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

import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import type { TFunction } from 'i18next';
import styles from './explore-log-order.module.css';

export function logSortHeaderButton(label: string, direction: 'ascending' | 'descending' | undefined, t: TFunction) {
  return (
    <button
      type="button"
      className={styles.header}
      title={t('explore.logSort.hint')}
      aria-label={t('explore.logSort.menu', { field: label })}
    >
      <span className={styles.label} title={label}>
        {label}
      </span>
      {direction && (
        <span aria-hidden>
          {direction === 'ascending' && <ArrowUpOutlined />}
          {direction === 'descending' && <ArrowDownOutlined />}
        </span>
      )}
    </button>
  );
}
