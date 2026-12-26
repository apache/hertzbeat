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

import { Button } from 'antd';
import type { TFunction } from 'i18next';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { patternRowsForValue, patternValueCounts, type LogPattern } from '../model/explore-log-patterns';
import type { LogRow } from '../model/explore-signal-contract';
import { TransactionRailFrame } from './explore-log-transaction-frame';
import { LogTransactionRows } from './explore-log-transaction-rows';
import { PatternPager, PatternSearch } from './log-pattern-controls';
import styles from './log-pattern-controls.module.css';
import tableStyles from './explore-log-transactions.module.css';

type InspectionProps = { group: LogPattern; timeZone: string | undefined; t: TFunction };

export function PatternInspection({
  group,
  initialSlot,
  timeZone,
  onClose,
  t
}: InspectionProps & { initialSlot: number; onClose: () => void }) {
  const [slot, setSlot] = useState(initialSlot);
  return (
    <TransactionRailFrame label={t('explore.logPatterns.inspect')} onClose={onClose}>
      <header>
        <h2 className={styles.template}>
          {group.parts.map((part, i) => (
            <Fragment key={i}>
              {i > 0 && (
                <Button
                  size="small"
                  type={slot === i - 1 ? 'primary' : 'default'}
                  aria-pressed={slot === i - 1}
                  aria-label={t('explore.logPatterns.variable', { index: i })}
                  onClick={() => setSlot(i - 1)}
                >
                  {'?' + i}
                </Button>
              )}
              {part}
            </Fragment>
          ))}
        </h2>
        <Button onClick={onClose}>{t('explore.logPatterns.back')}</Button>
      </header>
      {group.parts.length > 1 ? (
        <VariableInspection key={slot} {...{ group, timeZone, t, slot }} />
      ) : (
        <PatternMembers rows={group.rows} timeZone={timeZone} t={t} />
      )}
    </TransactionRailFrame>
  );
}

function VariableInspection({ group, timeZone, t, slot }: InspectionProps & { slot: number }) {
  const [selected, select] = useState<string>();
  const counts = useMemo(() => patternValueCounts(group, slot), [group, slot]);
  const members = useMemo(() => patternRowsForValue(group, slot, selected), [group, slot, selected]);
  return (
    <>
      <VariableDistribution
        counts={counts}
        total={group.rows.length}
        slot={slot}
        selected={selected}
        select={select}
        t={t}
      />
      <PatternMembers key={JSON.stringify(selected)} rows={members} timeZone={timeZone} t={t} />
    </>
  );
}

type DistributionProps = {
  counts: [string, number][];
  total: number;
  slot: number;
  selected: string | undefined;
  select: (v: string | undefined) => void;
  t: TFunction;
};

function VariableDistribution({ counts, total, slot, selected, select, t }: DistributionProps) {
  const [filter, setFilter] = useState(''),
    [page, setPage] = useState(0);
  const matches = counts.filter(([value]) => value.includes(filter));
  const { i18n } = useTranslation();
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 });
  return (
    <section className={tableStyles.scroll} aria-label={t('explore.logPatterns.distribution', { index: slot + 1 })}>
      <h3>{t('explore.logPatterns.distribution', { index: slot + 1 })}</h3>
      {counts.length > 10 && (
        <PatternSearch
          label={t('explore.logPatterns.findValue')}
          value={filter}
          change={next => {
            setFilter(next);
            setPage(0);
          }}
        />
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">{t('explore.logPatterns.value')}</th>
            <th scope="col">{t('explore.logPatterns.count')}</th>
            <th scope="col">{t('explore.logPatterns.share')}</th>
          </tr>
        </thead>
        <tbody>
          {matches.slice(page * 10, page * 10 + 10).map(([value, count]) => (
            <tr key={value}>
              <td>
                <Button type="link" aria-pressed={selected === value} onClick={() => select(value)}>
                  {value}
                </Button>
              </td>
              <td>{count}</td>
              <td>{percent.format(count / total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!matches.length && <p role="status">{t('explore.logFacets.empty')}</p>}
      <PatternPager total={matches.length} size={10} page={page} onPage={setPage} t={t} />
      {selected !== undefined && (
        <Button size="small" onClick={() => select(undefined)}>
          {t('explore.logPatterns.clearValue', { value: selected })}
        </Button>
      )}
    </section>
  );
}

export function PatternMembers({
  rows,
  timeZone,
  t,
  hint
}: {
  rows: LogRow[];
  timeZone: string | undefined;
  t: TFunction;
  hint?: string;
}) {
  const [page, setPage] = useState(0);
  return (
    <section aria-label={t('explore.logPatterns.inspect')}>
      <p>{hint ?? t('explore.logPatterns.memberHint', { count: rows.length })}</p>
      <LogTransactionRows key={page} rows={rows.slice(page * 100, page * 100 + 100)} timeZone={timeZone} t={t} />
      <PatternPager page={page} total={rows.length} size={100} onPage={setPage} t={t} />
    </section>
  );
}
