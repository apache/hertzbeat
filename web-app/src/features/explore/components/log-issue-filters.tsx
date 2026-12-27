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

import { Button, Input, Select } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IssueFilters, IssueOrder } from '../model/log-error-issues';
import styles from './log-issues.module.css';

export function LogIssueFilters({ filters, onApply }: { filters: IssueFilters; onApply: (v: IssueFilters) => void }) {
  const { t } = useTranslation();
  const [term, setTerm] = useState(filters.filter),
    [release, setRelease] = useState(filters.release);
  return (
    <form
      className={styles.filters}
      onSubmit={event => {
        event.preventDefault();
        onApply({ ...filters, filter: term, release });
      }}
    >
      <Input
        aria-label={t('explore.logIssues.filter')}
        placeholder={t('explore.logIssues.filter')}
        value={term}
        maxLength={256}
        onChange={e => setTerm(e.target.value)}
      />
      <Input
        aria-label={t('explore.logIssues.release')}
        placeholder={t('explore.logIssues.release')}
        value={release}
        maxLength={256}
        onChange={e => setRelease(e.target.value)}
      />
      <Button htmlType="submit">{t('explore.logIssues.apply')}</Button>
      <label>
        {t('explore.logIssues.lifecycle.visibility')}{' '}
        <Select
          aria-label={t('explore.logIssues.lifecycle.visibility')}
          className={styles.issueSelect ?? ''}
          value={filters.excluded ? 'excluded' : 'included'}
          onChange={value => onApply({ ...filters, excluded: value === 'excluded' })}
          options={['included', 'excluded'].map(value => ({ value, label: t('explore.logIssues.lifecycle.' + value) }))}
        />
      </label>
      <label>
        {t('explore.logIssues.sort')}{' '}
        <Select<IssueOrder>
          aria-label={t('explore.logIssues.sort')}
          className={styles.orderSelect ?? ''}
          value={filters.order}
          onChange={order => onApply({ ...filters, order })}
          options={(['users', 'sessions', 'count', 'first', 'last'] as const).map(value => ({
            value,
            label: t('explore.logIssues.' + value)
          }))}
        />
      </label>
    </form>
  );
}
