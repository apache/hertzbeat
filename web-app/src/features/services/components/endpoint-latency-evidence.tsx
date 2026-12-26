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

import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import type { EndpointLatencyDistribution } from '../model/endpoint-latency';
import type { ServiceRead } from '../model/services-model';
import styles from './endpoint-latency-evidence.module.css';

export function EndpointLatencyEvidence({
  data,
  action
}: {
  data: ServiceRead<EndpointLatencyDistribution>;
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  if (data.kind === 'loading' || data.kind === 'idle') return <p role="status">{t('services.state.loading')}</p>;
  if (data.kind !== 'ready') return <p role="status">{t('services.state.' + data.kind)}</p>;
  if (data.data.latencySamples === 0) return <p role="status">{t('services.endpointLatency.empty')}</p>;
  return <LatencyDistribution value={data.data} action={action} />;
}

function LatencyDistribution({ value, action }: { value: EndpointLatencyDistribution; action?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const title = t('services.endpointLatency.title');
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const peak = Math.max(...value.buckets.map(bucket => bucket.count));
  const measures = { P50: value.latencyP50Ms, P95: value.latencyP95Ms, P99: value.latencyP99Ms };
  return (
    <figure className={styles.figure}>
      <figcaption>
        <span>
          {title} · {t('serviceMap.timingSamples', { count: value.latencySamples })}
        </span>
        {action}
      </figcaption>
      <dl className={styles.quantiles}>
        {Object.entries(measures).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value === null ? t('services.unknown') : number.format(value) + ' ms'}</dd>
          </div>
        ))}
      </dl>
      <ul className={styles.buckets} aria-label={title}>
        {value.buckets.map((bucket, index) => {
          const lower = value.buckets[index - 1]?.upperMs ?? 0;
          const label =
            bucket.upperMs === null
              ? t('services.endpointLatency.atLeast', { min: lower })
              : t(index === 0 ? 'services.endpointLatency.below' : 'services.endpointLatency.between', {
                  min: lower,
                  max: bucket.upperMs
                });
          return (
            <li key={bucket.upperMs ?? 'open'}>
              <span>{label}</span>
              <span aria-hidden="true" className={styles.track}>
                <span className={styles.bar} style={{ inlineSize: (100 * bucket.count) / peak + '%' }} />
              </span>
              <span>{number.format(bucket.count)}</span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
