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

import { Button, Input, Modal, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetricPlan, MetricQueryRow } from '@/platform/perses';
import { applyMetricAsk, metricAskLocks, type MetricAskResult, type MetricAskScope } from '../model/metric-ask';
import { metricAdvancedSummary } from './metric-query-summary';

export type MetricAskProps = {
  requestProposal: (
    scope: MetricAskScope,
    row: MetricQueryRow,
    question: string,
    signal: AbortSignal
  ) => Promise<MetricAskResult>;
  identity: string;
  scope: MetricAskScope;
  row: MetricQueryRow;
  plan: MetricPlan;
  onChange: (value: MetricPlan) => void;
};
type Review = { identity: string; result: MetricAskResult | { state: 'pending' | 'failed' } };

function useQuestionReview({ scope, row, plan, identity: principal, requestProposal }: MetricAskProps) {
  const [question, setQuestion] = useState('');
  const [review, setReview] = useState<Review>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const identity = JSON.stringify([scope, row, principal]);
  const result = review?.identity === identity ? review.result : undefined;
  const next =
    result?.state === 'ready' ? applyMetricAsk(plan, row.refId, result.row, metricAskLocks(scope)) : undefined;
  const proposed = next?.queries.find(item => item.refId === row.refId);
  const status = review && !result ? 'stale' : result?.state === 'ready' && !next ? 'conflict' : result?.state;
  const change = (text: string) => {
    pending.current?.abort();
    setQuestion(text);
    setReview(undefined);
  };
  async function generate() {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setReview({ identity, result: { state: 'pending' } });
    try {
      const response = await requestProposal(scope, row, question.trim(), request.signal);
      if (!request.signal.aborted) setReview({ identity, result: response });
    } catch {
      if (!request.signal.aborted) setReview({ identity, result: { state: 'failed' } });
    }
  }
  return { question, change, status, next, proposed, generate };
}

export function MetricAskDialog(props: MetricAskProps & { close: () => void }) {
  const { row, onChange, close } = props;
  const { t } = useTranslation();
  const { question, change, status, next, proposed, generate } = useQuestionReview(props);
  return (
    <Modal
      open
      onCancel={close}
      title={t('explore.metricAsk.title', { ref: row.refId.toUpperCase() })}
      footer={
        <Space>
          <Button onClick={close}>{t('explore.metricAsk.cancel')}</Button>
          <Button
            type={next ? 'default' : 'primary'}
            loading={status === 'pending'}
            disabled={!question.trim()}
            onClick={() => void generate()}
          >
            {t('explore.metricAsk.generate')}
          </Button>
          {next && (
            <Button
              type="primary"
              onClick={() => {
                onChange(next);
                close();
              }}
            >
              {t('explore.metricAsk.apply')}
            </Button>
          )}
        </Space>
      }
    >
      <label>
        {t('explore.metricAsk.question')}
        <Input.TextArea autoFocus maxLength={512} rows={2} value={question} onChange={e => change(e.target.value)} />
      </label>
      {proposed && <MetricAskExpression row={proposed} scope={props.scope} />}
      {status && status !== 'ready' && <p role="status">{t(`explore.metricAsk.${status}`)}</p>}
    </Modal>
  );
}

function MetricAskExpression({ row, scope }: Pick<MetricAskProps, 'row' | 'scope'>) {
  const { t } = useTranslation();
  const grouping = row.groupBy ? ' by {' + row.groupBy + '}' : '';
  const selection = `${row.aggregation || 'sum'}:${row.metric}{${row.metricFilter || '*'}}${grouping}`;
  const scopeFilters = Object.entries(metricAskLocks(scope))
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
    .join(' · ');
  return (
    <pre aria-label={t('explore.metricAsk.expression')} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      <code>{[selection, metricAdvancedSummary(row, t), scopeFilters].filter(Boolean).join('\n')}</code>
    </pre>
  );
}
