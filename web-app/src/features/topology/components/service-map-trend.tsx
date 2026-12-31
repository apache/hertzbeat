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
import { serviceBucketClock, type CallBucket } from '../model/service-trend';
import type { ExactTimeWindow } from '@/shared/query-context';
import styles from './service-map-trend.module.css';

type Measure = 'volume' | 'requests' | 'errors' | 'latency';
type ChartProps = {
  buckets: CallBucket[];
  window: ExactTimeWindow;
  zone?: string | undefined;
  measure: Measure;
  wide?: boolean;
  scaleMaximum?: number;
  plotWidth?: number;
};
type Side = 'sender' | 'receiver' | 'combined';
function duration(b: CallBucket, side: Side) {
  return side === 'combined' ? b.latencyP95Ms : (b.measurements?.[`${side}P95Ms`] ?? null);
}
function latencySides(buckets: CallBucket[]): Side[] {
  if (!buckets.some(b => b.measurements)) return ['combined'];
  return (['sender', 'receiver'] as const).filter(side =>
    buckets.some(b => (b.measurements?.[`${side}Samples`] ?? 0) > 0)
  );
}
function geometry(props: ChartProps, sides: Side[]) {
  const { buckets, window, measure, wide } = props;
  const width = props.plotWidth ?? 256;
  const height = wide ? 108 : 58;
  const maximum = Math.max(
    props.scaleMaximum ?? 0,
    ...buckets.flatMap(b =>
      measure === 'latency' ? sides.map(s => duration(b, s) ?? 0) : measure === 'errors' ? b.errors : b.requests
    )
  );
  const left = wide ? 30 : 4;
  const x = (b: CallBucket) => left + ((width - left - 8) * (b.start - window.from)) / (window.to - window.from);
  const y = (n: number) => height - ((height - 6) * n) / Math.max(maximum, 1);
  return { width, height, left, maximum, x, y, step: Math.ceil((window.to - window.from) / 24) };
}
type Plot = ReturnType<typeof geometry>;
function LatencySeries({
  buckets,
  side,
  plot,
  clock
}: {
  buckets: CallBucket[];
  side: Side;
  plot: Plot;
  clock: Intl.DateTimeFormat;
}) {
  const { t, i18n } = useTranslation();
  const label = t(side === 'combined' ? 'services.latencyP95' : 'serviceMap.' + side + 'P95');
  return (
    <g data-side={side}>
      {buckets.map((b, i) => {
        const value = duration(b, side);
        if (value === null) return null;
        const prev = buckets[i - 1],
          prior = prev ? duration(prev, side) : null;
        const samples = side === 'combined' ? undefined : b.measurements?.[`${side}Samples`];
        return (
          <g key={b.start}>
            <title>
              {clock.format(b.start)} · {label} {value.toLocaleString(i18n.language, { maximumFractionDigits: 2 })} ms
              {samples !== undefined && ' · ' + t('serviceMap.timingSamples', { count: samples })}
            </title>
            {prev && prior !== null && b.start - prev.start <= plot.step && (
              <line x1={plot.x(prev)} y1={plot.y(prior)} x2={plot.x(b)} y2={plot.y(value)} className={styles.latency} />
            )}
            <circle cx={plot.x(b)} cy={plot.y(value)} r={side === 'sender' ? 3.5 : 2} className={styles.point} />
          </g>
        );
      })}
    </g>
  );
}
function CountBars({
  buckets,
  measure,
  plot,
  clock
}: {
  buckets: CallBucket[];
  measure: Measure;
  plot: Plot;
  clock: Intl.DateTimeFormat;
}) {
  return (
    <>
      {buckets.map(b => (
        <g key={b.start}>
          <title>
            {clock.format(b.start)} ·{' '}
            {measure === 'volume' ? b.requests + ' / ' + b.errors : measure === 'errors' ? b.errors : b.requests}
          </title>
          {measure !== 'errors' && (
            <rect
              x={plot.x(b)}
              y={plot.y(b.requests)}
              width={7}
              height={plot.height - plot.y(b.requests)}
              className={styles.requests}
            />
          )}
          {measure !== 'requests' && (
            <rect
              x={plot.x(b)}
              y={plot.y(b.errors)}
              width={7}
              height={plot.height - plot.y(b.errors)}
              className={styles.errors}
            />
          )}
          {measure === 'errors' && b.errors === 0 && (
            <line x1={plot.x(b)} x2={plot.x(b) + 7} y1={plot.height} y2={plot.height} className={styles.zero} />
          )}
        </g>
      ))}
    </>
  );
}
const titles = {
  volume: 'serviceMap.requestsErrors',
  requests: 'services.requests',
  errors: 'services.errorRequests',
  latency: 'services.latencyP95'
} as const;
function ChartAxis({ plot, counts }: { plot: Plot; counts: boolean }) {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, { notation: 'compact', maximumFractionDigits: 1 });
  const middle = counts ? Math.round(plot.maximum / 2) : plot.maximum / 2;
  const ticks = [...new Set([0, middle, plot.maximum])];
  return ticks.map(value => (
    <g key={value}>
      <line x1={plot.left} x2={plot.width} y1={plot.y(value)} y2={plot.y(value)} className={styles.axis} />
      <text x={plot.left - 4} y={plot.y(value)} textAnchor="end" dominantBaseline="middle" className={styles.tick}>
        {format.format(value)}
      </text>
    </g>
  ));
}
function LatencyLegend({ sides }: { sides: Side[] }) {
  const { t } = useTranslation();
  if (sides.includes('combined') || sides.length === 0) return null;
  return (
    <ul className={styles.legend}>
      {sides.map(side => (
        <li key={side} data-side={side}>
          {t('serviceMap.' + side + 'P95')}
        </li>
      ))}
    </ul>
  );
}

export function BucketChart(props: ChartProps) {
  const { buckets, window, zone, measure } = props,
    { t, i18n } = useTranslation();
  const sides = latencySides(buckets),
    plot = geometry(props, sides);
  const title = t(titles[measure]),
    latency = measure === 'latency';
  const clock = serviceBucketClock(i18n.language, zone, window, plot.step);
  if (latency && !sides.some(side => buckets.some(b => duration(b, side) !== null))) {
    return (
      <figure className={styles.chart}>
        <figcaption>{title}</figcaption>
        <p role="status">{t('serviceMap.noSamples')}</p>
      </figure>
    );
  }
  const unit = latency ? 'ms' : '';
  const scale = props.wide ? '' : plot.maximum.toLocaleString(i18n.language, { maximumFractionDigits: 1 });
  const scaleLabel = [scale, unit].filter(Boolean).join(' ');
  return (
    <figure className={styles.chart} data-wide={props.wide}>
      <figcaption>
        {title}
        {scaleLabel && <span>{scaleLabel}</span>}
      </figcaption>
      {latency && <LatencyLegend sides={sides} />}
      <svg viewBox={`0 0 ${plot.width} ${plot.height + 2}`} role="img" aria-label={title}>
        {props.wide ? (
          <ChartAxis plot={plot} counts={!latency} />
        ) : (
          <line x1={0} y1={plot.height} x2={plot.width} y2={plot.height} className={styles.axis} />
        )}
        {latency ? (
          sides.map(side => <LatencySeries key={side} side={side} buckets={buckets} plot={plot} clock={clock} />)
        ) : (
          <CountBars buckets={buckets} measure={measure} plot={plot} clock={clock} />
        )}
      </svg>
      <div>
        <time>{clock.format(window.from)}</time>
        <time>{clock.format(window.to)}</time>
      </div>
    </figure>
  );
}
