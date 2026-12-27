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

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'antd';
import type { ExactTimeWindow } from '@/shared/query-context';
import { formatShortLocalTimeRange } from '@/shared/time';
import { validSampleWindow } from '../model/explore-observed-window';
import { MetricExemplarDisclosure } from '../components/metric-exemplar-disclosure';
import { MetricExemplarTable } from '../components/metric-exemplar-table';
import { useMetricExemplars } from '../controller/use-metric-exemplars';
import { metricExemplarPath, metricExemplarSources } from '../model/metric-exemplars';
import type { MetricExploreQuery } from '../model/explore-query';

type Props = { query: MetricExploreQuery; window: ExactTimeWindow; revision: number };
type Source = ReturnType<typeof metricExemplarSources>[number];

export function MetricExemplarEvidence(props: Props) {
  const { t, i18n } = useTranslation();
  const { query, window } = props;
  const sources = useMemo(() => metricExemplarSources(query, window), [query, window]);
  if (!sources.length) return null;
  return (
    <MetricExemplarDisclosure>
      {sources.map(source => (
        <section key={`${source.refId}:${source.window.from}:${source.window.to}`}>
          {sources.length > 1 && (
            <h4>
              {source.refId.toUpperCase()} · {source.query.query}
              {(source.window.from !== window.from || source.window.to !== window.to) &&
                ' · ' +
                  formatShortLocalTimeRange(source.window.from, source.window.to, {
                    date: true,
                    locale: i18n.language,
                    timeZone: query.timeZone ?? 'UTC'
                  })}
            </h4>
          )}
          {validSampleWindow(source.window.from, source.window.to) ? (
            <SourceEvidence {...props} source={source} />
          ) : (
            <p>{t('explore.metricExemplars.range')}</p>
          )}
        </section>
      ))}
    </MetricExemplarDisclosure>
  );
}

function SourceEvidence({ query, window, revision, source }: Props & { source: Source }) {
  const { t } = useTranslation();
  const read = useMetricExemplars(source.query, source.window, revision);
  if (!read.data)
    return (
      <p role="status">
        {t(read.message)}{' '}
        {read.retry && (
          <Button size="small" onClick={() => void read.retry()}>
            {t('common.retry')}
          </Button>
        )}
      </p>
    );
  return (
    <MetricExemplarTable
      rows={read.data.exemplars}
      truncated={read.data.truncated}
      timeZone={query.timeZone ?? 'UTC'}
      tracePath={sample => metricExemplarPath(query, window, source.window, sample)}
    />
  );
}
