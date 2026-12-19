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

import { Button, Space, Tag, Typography } from 'antd';
import { useId } from 'react';
import { onboardingDemoHash } from '@/shared/query-context/onboarding-scope';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import { signalHint } from '../model/instrumentation-troubleshooting';
import { buildQueryJump } from '../model/instrumentation-handoff';
import type { Signal, DetectionResponse } from '../model/instrumentation-v2-contract';
import styles from './instrumentation-guide.module.css';
export function UnobservedSignal(props: {
  signal: Signal;
  state: 'excluded' | 'idle' | 'unknown' | 'checkingNow';
  preview?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.unobserved} data-signal-state={props.signal}>
      <strong>{t(`instrumentation.signal.${props.signal}`)}</strong>
      {props.preview && <Tag color="warning">{t('instrumentation.capability.preview')}</Tag>}
      <Typography.Text type="secondary">{t(`instrumentation.detection.${props.state}`)}</Typography.Text>
    </div>
  );
}

function statusLabel(response: DetectionResponse, signal: Signal, missedWindow: boolean) {
  const result = response.signals[signal];
  if (missedWindow) return 'instrumentation.detection.notObserved';
  if (result.errorCode === 'collector_unavailable') return 'instrumentation.detection.unknown';
  return `instrumentation.detection.status.${result.status}`;
}

export function SignalRow(props: {
  preview: boolean;
  demo: boolean;
  locked: boolean;
  signal: Signal;
  response: DetectionResponse;
  metric?: { name?: string | undefined; loading: boolean } | undefined;
}) {
  const { t } = useTranslation();
  const id = useId();
  const result = props.response.signals[props.signal];
  const missedWindow = result.status === 'waiting' && props.response.detectedAt >= props.response.context.windowEndAt;
  return (
    <div className={styles.signalRow} data-check-result={props.signal} data-signal-state={props.signal}>
      <Space wrap>
        <strong id={id}>{t(`instrumentation.signal.${props.signal}`)}</strong>
        {props.preview && <Tag color="warning">{t('instrumentation.capability.preview')}</Tag>}
        <Tag color={missedWindow ? 'default' : statusColor(result.status)}>
          {t(statusLabel(props.response, props.signal, missedWindow))}
        </Tag>
      </Space>
      {result.status === 'received' && result.lastReceivedAt && <ReceivedTime value={result.lastReceivedAt} />}
      {result.errorCode && (
        <Typography.Text type="secondary">
          {(result.status !== 'waiting' || missedWindow) && (
            <span>
              {t(
                missedWindow
                  ? 'instrumentation.detection.noneInWindow'
                  : `instrumentation.detection.error.${result.errorCode}`,
                { defaultValue: t('common.unavailable') }
              )}
            </span>
          )}
          {result.status === 'waiting' && (
            <span data-next-signal={props.signal}>
              {' '}
              {t(`instrumentation.help.signal.${signalHint(props.response.context.recipeId, props.signal)}`)}
            </span>
          )}
        </Typography.Text>
      )}
      {result.status === 'received' && <SignalLink {...props} description={id} />}
    </div>
  );
}

function ReceivedTime({ value }: { value: number }) {
  const { t } = useTranslation();
  const time = formatShortLocalTime(value, { milliseconds: true });
  return (
    <time
      dateTime={new Date(value).toISOString()}
      title={formatShortLocalTime(value, { date: true, year: true, milliseconds: true })}
      aria-label={t('instrumentation.detection.lastReceived', { time })}
    >
      {time}
    </time>
  );
}

function SignalLink(props: Parameters<typeof SignalRow>[0] & { description: string }) {
  const { t } = useTranslation();
  const { signal, response } = props;
  const jump = response.queryJumps.find(item => item.signal === signal);
  const loading = signal === 'metrics' && Boolean(props.metric?.loading);
  const end = response.context.windowEndAt;
  const href =
    !props.locked && !loading && jump?.enabled && jump.context.startedAt < Math.min(end, jump.context.detectedAt)
      ? buildQueryJump(signal, jump.context, end, props.metric?.name) + (props.demo ? onboardingDemoHash : '')
      : undefined;
  return (
    <Button
      size="small"
      aria-describedby={props.description}
      disabled={!href}
      loading={loading}
      {...(href ? { href, target: '_blank', rel: 'noopener noreferrer' } : {})}
    >
      {t('instrumentation.action.openExplore')}
    </Button>
  );
}

function statusColor(status: string | undefined) {
  if (status === 'received') return 'success';
  if (status === 'waiting') return 'processing';
  return 'error';
}
