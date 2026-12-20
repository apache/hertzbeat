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

import { LogGroupToolbar } from './log-group-toolbar';
import { formatShortLocalTimeRange } from '@/shared/time';
import { normalizeInvestigationTimeZone } from '@/shared/query-context';
import { logTimestampMs } from '../model/explore-signal-model';
import { LogExportMenu } from './explore-log-export-menu';
import { logExportCsv, resultDownload } from '../model/explore-log-export';
import { PatternTable } from './log-pattern-table';
import { useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';

import { groupLogPatterns, findLogPatterns, type LogPattern } from '../model/explore-log-patterns';
import { defaultPatternSettings, observedPatternFields } from '../model/log-pattern-fields';
import type { LogRow } from '../model/explore-signal-contract';
import { PatternInspection } from './log-pattern-inspection';
import { PatternFields, PatternFilters, PatternPager } from './log-pattern-controls';
import styles from './explore-log-transactions.module.css';

type Props = { rows: LogRow[]; total: number; timeZone: string | undefined; t: TFunction };
const pageSize = 50;
const initialFilters = { rarest: false, filter: '' };

function usePatternInspection() {
  const [selected, select] = useState<{ group: LogPattern; slot: number }>();
  const trigger = useRef<HTMLElement | null>(null);
  const open = (group: LogPattern, button: HTMLElement, slot: number) => {
    trigger.current = button;
    select({ group, slot });
  };
  const close = () => {
    select(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return { selected, select, open, close };
}

function usePatternPage(groups: LogPattern[]) {
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState(initialFilters);
  const { filter, rarest } = filters;
  const matches = useMemo(() => findLogPatterns(groups, filter, rarest), [groups, filter, rarest]);
  const changeFilters = (next: typeof initialFilters) => {
    setFilters(next);
    setPage(0);
  };
  return { filters, matches, page, setPage, changeFilters };
}

export function ExploreLogPatterns({ rows, total, timeZone, t }: Props) {
  const [settings, setSettings] = useState(defaultPatternSettings);
  const fields = useMemo(() => observedPatternFields(rows), [rows]);
  const { groups, sampled, excluded } = useMemo(() => groupLogPatterns(rows, total, settings), [rows, total, settings]);
  const { selected, select, open, close } = usePatternInspection();
  const { filters, matches, page, setPage, changeFilters } = usePatternPage(groups);
  const { filter } = filters;
  const { source, groupBy } = settings;
  return (
    <section className={styles.patternResults}>
      <LogGroupToolbar actions={<PatternExport {...{ matches, groupBy, source, total, sampled, filter, page, t }} />}>
        <h2>{t('explore.logPatterns.title')}</h2>
        <span>{t('explore.logPatterns.summary', { count: groups.length, sampled, total })}</span>
      </LogGroupToolbar>
      <PatternFields
        {...{ settings, fields, t }}
        change={next => {
          setSettings(next);
          changeFilters(initialFilters);
          select(undefined);
        }}
      />
      <p>{t('explore.logPatterns.method')}</p>
      {total > sampled && <PatternSampleWindow {...{ rows, timeZone, total, t }} />}
      {excluded > 0 && <p>{t('explore.logPatterns.excluded', { count: excluded })}</p>}
      {groups.length ? (
        <>
          <PatternFilters total={groups.length} size={pageSize} t={t} value={filters} change={changeFilters} />
          <PatternTable
            rows={matches.slice(page * pageSize, (page + 1) * pageSize)}
            {...{ groupBy, t, open }}
            selected={selected?.group}
          />
          {!matches.length && <p role="status">{t('explore.logFacets.empty')}</p>}
          <PatternPager total={matches.length} page={page} onPage={setPage} size={pageSize} t={t} />
          {selected && (
            <PatternInspection
              group={selected.group}
              initialSlot={selected.slot}
              onClose={close}
              t={t}
              timeZone={timeZone}
            />
          )}
        </>
      ) : (
        <p role="status">{t('explore.logPatterns.empty')}</p>
      )}
    </section>
  );
}

function PatternSampleWindow({ rows, timeZone, total, t }: Props) {
  const newest = rows[0],
    oldest = rows.at(-1);
  const from = oldest && logTimestampMs(oldest),
    to = newest && logTimestampMs(newest);
  const range =
    from !== undefined && to !== undefined && from <= to
      ? formatShortLocalTimeRange(from, to, { date: true, timeZone: normalizeInvestigationTimeZone(timeZone) })
      : undefined;
  return (
    <p role="status">
      {range
        ? t('explore.logPatterns.sampleWindow', { range })
        : t('explore.logPatterns.truncated', { sampled: rows.length, total })}
    </p>
  );
}

function PatternExport({
  matches,
  groupBy,
  source,
  total,
  sampled,
  filter,
  page,
  t
}: Pick<Props, 'total' | 't'> & {
  groupBy: string[];
  source: string;
  sampled: number;
  matches: LogPattern[];
  filter: string;
  page: number;
}) {
  if (!matches.length) return null;
  return (
    <LogExportMenu
      current="page"
      all="sample"
      owner={matches}
      t={t}
      download={(scope, format) => {
        const shown = scope === 'all' ? matches : matches.slice(page * pageSize, (page + 1) * pageSize);
        const patterns = shown.map(p => ({
          template: p.template,
          dimensions: p.dimensions,
          count: p.rows.length,
          parts: p.parts,
          members: p.rows.map(({ logRecordUid, timeUnixNano }) => ({ logRecordUid, timeUnixNano }))
        }));
        return resultDownload(
          'patterns-' + (scope === 'all' ? 'sample' : 'page-' + (page + 1)),
          format,
          { source, groupBy, total, sampled, filter, patterns },
          () =>
            logExportCsv(
              ['pattern', ...groupBy, 'count'],
              patterns.map(p => [
                p.template,
                ...p.dimensions.map(v => (typeof v === 'boolean' ? String(v) : v)),
                p.count
              ])
            )
        );
      }}
    />
  );
}
