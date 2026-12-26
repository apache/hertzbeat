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

import { formatShortLocalTimeRange } from '@/shared/time';
import type { LogAskContext, LogAskProposal, LogAskResult } from '../model/log-ask';

function useLogQuestion(context: LogAskContext) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<LogAskResult | { state: 'pending' | 'failed' }>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function generate() {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setResult({ state: 'pending' });
    try {
      const response = await context.request(context.scope, question.trim(), request.signal);
      if (!request.signal.aborted) setResult(response);
    } catch {
      if (!request.signal.aborted) setResult({ state: 'failed' });
    }
  }
  function change(text: string) {
    pending.current?.abort();
    setResult(undefined);
    setQuestion(text);
  }
  const state = context.literal ? 'literal' : result?.state;
  const statusGroup =
    state === 'pending' || state === 'failed' || state === 'model_unavailable' ? 'metricAsk' : 'logAsk';
  const ready = result && 'search' in result && !context.literal ? result : undefined;
  return { question, change, state, statusGroup, ready, generate };
}

export function LogAskDialog({ context, close }: { context: LogAskContext; close: () => void }) {
  const { t } = useTranslation();
  const { question, change, state, statusGroup, ready, generate } = useLogQuestion(context);
  return (
    <Modal
      open
      title={t('explore.logAsk.title')}
      onCancel={close}
      footer={
        <Space>
          <Button onClick={close}>{t('explore.metricAsk.cancel')}</Button>
          {!context.literal && (
            <Button
              type={ready ? 'default' : 'primary'}
              loading={state === 'pending'}
              disabled={!question.trim()}
              onClick={() => void generate()}
            >
              {t('explore.metricAsk.generate')}
            </Button>
          )}
          {ready && (
            <Button
              type="primary"
              onClick={() => {
                context.apply(ready.search, ready.state === 'ready_with_time' ? ready.window : undefined);
                close();
              }}
            >
              {t('explore.logAsk.apply')}
            </Button>
          )}
        </Space>
      }
    >
      {!context.literal && (
        <label>
          {t('explore.logAsk.question')}
          <Input.TextArea
            autoFocus
            maxLength={512}
            rows={2}
            value={question}
            placeholder={t('explore.logAsk.example')}
            onChange={event => change(event.target.value)}
          />
        </label>
      )}
      {ready && <LogAskPreview proposal={ready} zone={context.timeZone} />}
      {state && !ready && <p role="status">{t(`explore.${statusGroup}.${state}`)}</p>}
    </Modal>
  );
}

function LogAskPreview({ proposal, zone }: { proposal: LogAskProposal; zone: string }) {
  const { t } = useTranslation();
  return (
    <>
      <pre aria-label={t('explore.metricAsk.expression')} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <code>{proposal.search}</code>
      </pre>
      {proposal.state === 'ready_with_time' && (
        <p>
          {t('explore.logAsk.timeWindow', {
            preset: t('explore.timeRanges.' + proposal.window.preset),
            bounds: formatShortLocalTimeRange(proposal.window.start, proposal.window.end, {
              timeZone: zone,
              date: true
            }),
            zone
          })}
        </p>
      )}
      <p role="status">
        {t(proposal.state === 'ready' ? 'explore.logAsk.matched' : 'explore.logAsk.matchedWindow', {
          count: proposal.matchedCount
        })}
      </p>
    </>
  );
}
