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

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServiceTrendScope } from '../model/service-trend';
import {
  pairVersionEvidence,
  type ServiceVersionComparison,
  type VersionError,
  type VersionPair
} from '../model/service-version-comparison';
import { sampleWindow } from '../navigation/sample-window';
import { SampleTraceLink } from './sample-trace-link';
import { BucketChart } from './service-map-trend';
import styles from './service-version-comparison.module.css';
import table from './service-map-dependency-table.module.css';

type EvidenceProps = { scope: ServiceTrendScope; data: ServiceVersionComparison; pair: VersionPair };
type ComparisonRow = { name: string; label: string; baseline: ReactNode; comparison: ReactNode };

function ComparisonTable({
  heading,
  dimension,
  pair,
  rows,
  total
}: {
  heading: string;
  dimension: string;
  pair: VersionPair;
  rows: ComparisonRow[];
  total?: number | undefined;
}) {
  const { t } = useTranslation();
  return (
    <section className={styles.section} aria-label={heading}>
      <h3>{heading}</h3>
      {rows.length ? (
        <table className={table.measurements}>
          <thead>
            <tr>
              <th scope="col">{dimension}</th>
              <th scope="col">{pair.baseline}</th>
              <th scope="col">{pair.comparison}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.name}>
                <th scope="row">{row.label}</th>
                <td>{row.baseline ?? '—'}</td>
                <td>{row.comparison ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{t('serviceMap.noSamples')}</p>
      )}
      {total != null && total > rows.length && (
        <small>{t('serviceMap.context.comparisonCount', { shown: rows.length, total })}</small>
      )}
    </section>
  );
}

export function ServiceVersionEvidence(props: EvidenceProps) {
  return (
    <>
      <VersionTotals {...props} />
      <VersionTraffic {...props} />
      <VersionEndpoints {...props} />
      <VersionErrors {...props} />
    </>
  );
}

function VersionTotals({ data, pair }: EvidenceProps) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 });
  const baseline = data.totals.find(row => row.version === pair.baseline);
  const comparison = data.totals.find(row => row.version === pair.comparison);
  const latency = (value: number | null | undefined) => (value == null ? undefined : number.format(value) + ' ms');
  const counts = (value: number | null | undefined) => (value == null ? undefined : number.format(value));
  const measures = [
    { name: 'requests', label: t('services.requests'), format: (row: typeof baseline) => counts(row?.requests) },
    { name: 'errors', label: t('services.errorRequests'), format: (row: typeof baseline) => counts(row?.errors) },
    {
      name: 'rate',
      label: t('services.errorRate'),
      format: (row: typeof baseline) => row && percent.format(row.errors / row.requests)
    },
    { name: 'p95', label: t('services.latencyP95'), format: (row: typeof baseline) => latency(row?.latencyP95Ms) }
  ];
  return (
    <ComparisonTable
      heading={t('serviceMap.context.versionTotals')}
      dimension={t('serviceMap.context.comparisonMeasure')}
      pair={pair}
      rows={measures.map(({ name, label, format }) => ({
        name,
        label,
        baseline: format(baseline),
        comparison: format(comparison)
      }))}
    />
  );
}

function VersionEndpoints({ data, pair }: EvidenceProps) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const render = (row: (typeof data.endpoints)[number] | undefined) =>
    row &&
    t('serviceMap.context.versionEndpointValues', {
      requests: number.format(row.requests),
      errors: number.format(row.errors),
      latency: row.latencyP95Ms === null ? '—' : number.format(row.latencyP95Ms) + ' ms'
    });
  return (
    <ComparisonTable
      heading={t('serviceMap.context.endpointComparison')}
      dimension={t('serviceMap.resource')}
      pair={pair}
      total={data.endpointTotal}
      rows={pairVersionEvidence(data.endpoints, pair).map(group => ({
        name: group.name,
        label: group.name || t('services.unnamedOperation'),
        baseline: render(group.baseline),
        comparison: render(group.comparison)
      }))}
    />
  );
}

function VersionErrors({ scope, data, pair }: EvidenceProps) {
  const { t } = useTranslation();
  return (
    <ComparisonTable
      heading={t('serviceMap.context.errorTypeComparison')}
      dimension={t('serviceMap.context.errorType')}
      pair={pair}
      total={data.errorTypeTotal}
      rows={pairVersionEvidence(data.errorTypes, pair).map(group => ({
        name: group.name,
        label: group.name || t('serviceMap.context.unclassifiedError'),
        baseline: group.baseline && <ErrorEvidence scope={scope} sample={group.baseline} />,
        comparison: group.comparison && <ErrorEvidence scope={scope} sample={group.comparison} />
      }))}
    />
  );
}

function VersionTraffic({ scope, data, pair }: EvidenceProps) {
  const { t } = useTranslation();
  const sharedMaximum = Math.max(0, ...data.traffic.map(bucket => bucket.requests));
  return (
    <section className={styles.section} aria-label={t('serviceMap.requestsErrors')}>
      <h3>{t('serviceMap.requestsErrors')}</h3>
      <div className={styles.traffic}>
        {[pair.baseline, pair.comparison].map(version => {
          const buckets = data.traffic
            .filter(bucket => bucket.version === version)
            .map(bucket => ({ ...bucket, latencyP95Ms: null }));
          return (
            <div key={version}>
              <strong>{version}</strong>
              {buckets.length ? (
                <BucketChart
                  measure="volume"
                  buckets={buckets}
                  window={scope.window}
                  zone={scope.zone}
                  scaleMaximum={sharedMaximum}
                  plotWidth={440}
                  wide
                />
              ) : (
                <p>{t('serviceMap.noSamples')}</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ErrorEvidence({ scope, sample }: { scope: ServiceTrendScope; sample: VersionError }) {
  return (
    <span className={styles.evidence}>
      <span>{sample.requests.toLocaleString()}</span>
      <SampleTraceLink
        traceId={sample.traceId}
        spanId={sample.spanId}
        window={sampleWindow(scope.window, sample.seenAt)}
        timeZone={scope.zone}
      />
    </span>
  );
}
