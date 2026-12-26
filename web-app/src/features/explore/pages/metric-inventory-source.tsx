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

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useMetricLabelSuggestions } from '../controller/use-metric-label-suggestions';
import type { MetricLabelSuggestions } from '../model/explore-metric-inventory';
import type { MetricExploreQuery } from '../model/explore-query';
import { addMetricMatcher } from '../model/metric-label-matchers';
import { metricFilePermalink } from '../model/metric-catalog-usage';

type Scope = { query: MetricExploreQuery; window: ExactTimeWindow | undefined };

function constrain(query: MetricExploreQuery | undefined, key: string, value: string | undefined) {
  if (!query || value === undefined) return undefined;
  const metricFilter = addMetricMatcher(query.metricFilter ?? '', { field: key, operator: '=', value });
  return metricFilter === undefined ? undefined : { ...query, metricFilter };
}

function SourceValue({
  data,
  label,
  selected,
  change
}: {
  data: MetricLabelSuggestions;
  label: string;
  selected: string;
  change: (value: string) => void;
}) {
  const { t } = useTranslation();
  if (data.state === 'loading') return <p role="status">{t('common.loading')}</p>;
  if (data.state === 'permission') return <p>{t('common.permission.roleRequiredDescription')}</p>;
  if (data.state !== 'ready') return <p>{t('explore.metricUsage.sourceUnavailable')}</p>;
  if (!data.items.length) return <p>{t('explore.metricUsage.notReported', { field: label })}</p>;
  return (
    <>
      <label>
        {label}{' '}
        <select value={selected} onChange={e => change(e.target.value)}>
          {data.items.map(item => (
            <option key={item}>{item}</option>
          ))}
        </select>
      </label>
      {data.truncated && <p>{t('explore.metricInventory.tagsLimited', { count: data.items.length })}</p>}
    </>
  );
}

export function MetricInventorySource({ query, window }: Scope) {
  const { t } = useTranslation();
  const [pickedFile, setFile] = useState('');
  const [pickedLine, setLine] = useState('');
  const files = useMetricLabelSuggestions(query, window, 'code_file_path');
  const file = files.items.includes(pickedFile) ? pickedFile : files.items[0];
  const atFile = constrain(query, 'code_file_path', file);
  const lines = useMetricLabelSuggestions(atFile, window, 'code_line_number');
  const line = lines.items.includes(pickedLine) ? pickedLine : lines.items[0];
  const atLine = constrain(atFile, 'code_line_number', line);
  return (
    <section>
      <SourceValue data={files} label={t('explore.metricUsage.file')} selected={file ?? ''} change={setFile} />
      {file && (
        <SourceValue data={lines} label={t('explore.metricUsage.line')} selected={line ?? ''} change={setLine} />
      )}
      {file && lines.state === 'ready' && (
        <MetricSourceLink
          query={atLine ?? (lines.items.length ? undefined : atFile)}
          window={window}
          file={file}
          line={line}
        />
      )}
    </section>
  );
}

function MetricSourceLink({
  query,
  window,
  file,
  line
}: Omit<Scope, 'query'> & {
  query: MetricExploreQuery | undefined;
  file: string;
  line: string | undefined;
}) {
  const { t } = useTranslation();
  const repos = useMetricLabelSuggestions(query, window, 'vcs_repository_url_full');
  const repo = repos.state === 'ready' && !repos.truncated && repos.items.length === 1 ? repos.items[0] : undefined;
  const revisions = useMetricLabelSuggestions(
    constrain(query, 'vcs_repository_url_full', repo),
    window,
    'vcs_ref_head_revision'
  );
  const sha =
    revisions.state === 'ready' && !revisions.truncated && revisions.items.length === 1
      ? revisions.items[0]
      : undefined;
  const href = repo && sha ? metricFilePermalink(file, line, repo, sha) : undefined;
  const location = line ? file + ':' + line : file;
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" title={t('explore.metricUsage.openFile')}>
      <code>{location}</code>
    </a>
  ) : (
    <code>{location}</code>
  );
}
