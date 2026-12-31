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

import { Alert, Button, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';

import { isDemoRun, type SetupDraft } from '../model/instrumentation-setup';
import { SignalRow, UnobservedSignal } from './instrumentation-signal-row';
import { SIGNALS, type DetectionResponse, type RenderResponse } from '../model/instrumentation-v2-contract';
import type { ReceiptCatalogActionsView } from '../model/receipt-catalog-actions-model';
import { ReceiptCatalogActions } from './receipt-catalog-actions';
import styles from './instrumentation-guide.module.css';

type InstrumentationDetectionPanelProps = {
  response?: DetectionResponse;
  parameters?: SetupDraft | undefined;
  signals?: RenderResponse['signals'] | undefined;
  detecting: boolean;
  error: boolean;
  onRetry: () => void;
  onNewCheck: () => void;
  navigationDisabled?: boolean;
  receiptActions?: ReceiptCatalogActionsView;
  metric?: { name?: string | undefined; loading: boolean } | undefined;
};

export function InstrumentationDetectionPanel(props: InstrumentationDetectionPanelProps) {
  const { t } = useTranslation();
  if (props.error || !props.response) {
    return <DetectionPlaceholder {...props} />;
  }
  const response = props.response;
  const { sourceKind, recipeId, environment } = response.context;
  const demo = isDemoRun(sourceKind, recipeId, environment, props.parameters);
  return (
    <section className={styles.detection} aria-labelledby="instrumentation-detection-title">
      <Typography.Title id="instrumentation-detection-title" level={2}>
        {t('instrumentation.stage.detect')}
      </Typography.Title>
      <Typography.Text type="secondary">
        {t('instrumentation.detection.fixedWindow', {
          start: formatShortLocalTime(response.context.startedAt, { date: true }),
          end: formatShortLocalTime(response.context.windowEndAt, { date: true })
        })}
      </Typography.Text>
      <DetectionSummary response={response} demo={demo} />
      {SIGNALS.some(signal => response.signals[signal].status === 'received') && (
        <Typography.Text type="secondary">{t('instrumentation.detection.observationOnly')}</Typography.Text>
      )}
      {response.detectedAt >= response.context.windowEndAt && (
        <Typography.Text type="secondary">{t('instrumentation.detection.windowComplete')}</Typography.Text>
      )}
      {SIGNALS.map(signal =>
        response.signals[signal].status === 'unsupported' ? (
          <UnobservedSignal key={signal} signal={signal} state="excluded" />
        ) : (
          <SignalRow
            key={signal}
            signal={signal}
            demo={demo}
            preview={props.signals?.[signal] === 'preview'}
            response={response}
            locked={Boolean(props.navigationDisabled)}
            metric={props.metric}
          />
        )
      )}
      {props.receiptActions && !props.navigationDisabled && <ReceiptCatalogActions view={props.receiptActions} />}
      {response.polling.decision === 'manual_retry' && (
        <Button disabled={props.detecting} onClick={props.onRetry}>
          {t('instrumentation.action.retryDetection')}
        </Button>
      )}
      <Button disabled={props.detecting || Boolean(props.navigationDisabled)} onClick={props.onNewCheck}>
        {t('instrumentation.action.newDetection')}
      </Button>
    </section>
  );
}

function DetectionSummary({ response, demo }: { response: DetectionResponse; demo: boolean }) {
  const { t } = useTranslation();
  const monitored = SIGNALS.filter(key => response.signals[key].status !== 'unsupported');
  const received = monitored.filter(key => response.signals[key].status === 'received');
  const remaining = Math.max(0, Math.ceil((response.context.windowEndAt - response.detectedAt) / 1000));
  return (
    <div role="status" data-received={received.join(',')}>
      <Typography.Text strong>
        {demo && t('instrumentation.v2.directory.group.quick_start') + ' · '}
        {t('instrumentation.instructions.count', { seen: received.length, total: monitored.length })}
      </Typography.Text>
      {response.polling.decision === 'continue_polling' && remaining > 0 && (
        <div>{t('instrumentation.instructions.remaining', { seconds: remaining })}</div>
      )}
    </div>
  );
}

function DetectionPlaceholder({
  signals,
  error,
  detecting,
  onRetry,
  onNewCheck,
  navigationDisabled
}: InstrumentationDetectionPanelProps) {
  const { t } = useTranslation();
  const message = error
    ? 'instrumentation.detection.unavailable'
    : detecting
      ? 'instrumentation.detection.checking'
      : 'instrumentation.detection.notStarted';
  return (
    <div className={styles.checkActions}>
      <Alert type={error ? 'error' : 'info'} showIcon message={t(message)} />
      {signals && (
        <div className={styles.baseline}>
          {SIGNALS.map(key => (
            <UnobservedSignal
              key={key}
              signal={key}
              preview={signals[key] === 'preview'}
              state={
                signals[key] === 'unsupported' ? 'excluded' : error ? 'unknown' : detecting ? 'checkingNow' : 'idle'
              }
            />
          ))}
        </div>
      )}
      {(error || !detecting) && (
        <Button block disabled={Boolean(navigationDisabled)} type={error ? 'default' : 'primary'} onClick={onRetry}>
          {t(error ? 'instrumentation.action.retryDetection' : 'instrumentation.action.startDetection')}
        </Button>
      )}
      {error && (
        <Button block disabled={Boolean(navigationDisabled)} onClick={onNewCheck}>
          {t('instrumentation.action.newDetection')}
        </Button>
      )}
    </div>
  );
}
