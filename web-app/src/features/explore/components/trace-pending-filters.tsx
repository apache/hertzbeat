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
import { Tag } from 'antd';
import type { TFunction } from 'i18next';
import type { RefObject } from 'react';

import type { ExploreQuery } from '../model/explore-query';
import type { ExploreSubmissionViewModel } from '../model/explore-submission-model';
import { pendingTraceFilters } from '../model/trace-pending-filters';
import styles from './explore-active-filters.module.css';

type Props = {
  query: ExploreQuery;
  submission: Pick<ExploreSubmissionViewModel, 'draft' | 'updateField'>;
  queryRef: RefObject<HTMLDivElement>;
  t: TFunction;
};

export function TracePendingFilters({ query, submission, queryRef, t }: Props) {
  const { draft, updateField } = submission;
  if (query.signal !== 'traces' || draft.signal !== 'traces' || draft.traceStructure !== undefined) return null;
  const filters = pendingTraceFilters(query, draft, t);
  if (!filters) return null;
  const heading = t('exploreTrace.facets.pending');
  return (
    <div role="group" aria-label={heading} className={[styles.activeFilters, styles.pending].join(' ')}>
      <span className={styles.label} title={t('exploreTrace.analytics.draft')}>
        {heading}
      </span>
      {filters.map(({ key, label, clear }) => (
        <Tag key={key}>
          <span className={styles.pendingValue} title={label}>
            {label}
          </span>
          {clear && (
            <button
              type="button"
              className={styles.remove}
              aria-label={t('exploreTrace.facets.removePending', { filter: label })}
              onClick={() => {
                updateField(clear);
                queryRef.current?.querySelector<HTMLInputElement>('[data-trace-command] input[type="text"]')?.focus();
              }}
            >
              <CloseOutlined aria-hidden />
            </button>
          )}
        </Tag>
      ))}
    </div>
  );
}
