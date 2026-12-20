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

import { Button, Input } from 'antd';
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
      <Button htmlType="submit" size="small">
        {t('explore.logIssues.apply')}
      </Button>
      <label>
        {t('explore.logIssues.lifecycle.visibility')}{' '}
        <select
          value={filters.excluded ? 'excluded' : 'included'}
          onChange={e => onApply({ ...filters, excluded: e.target.value === 'excluded' })}
        >
          <option value="included">{t('explore.logIssues.lifecycle.included')}</option>
          <option value="excluded">{t('explore.logIssues.lifecycle.excluded')}</option>
        </select>
      </label>
      <label>
        {t('explore.logIssues.sort')}{' '}
        <select value={filters.order} onChange={e => onApply({ ...filters, order: e.target.value as IssueOrder })}>
          {['users', 'sessions', 'count', 'first', 'last'].map(v => (
            <option key={v} value={v}>
              {t('explore.logIssues.' + v)}
            </option>
          ))}
        </select>
      </label>
    </form>
  );
}
