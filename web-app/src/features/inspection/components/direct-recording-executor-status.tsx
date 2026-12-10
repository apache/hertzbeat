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
import { Button, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DirectRecordingView } from '../model/direct-recording';
import { recordingExecutorReason } from '../model/recording-executor-reason';

export function DirectRecordingExecutorStatus({ state }: { state: DirectRecordingView }) {
  const { t } = useTranslation();
  const { executors } = state;
  return (
    <>
      <ExecutorEvidence executors={executors} />
      <Button
        loading={executors.isFetching}
        disabled={state.pending || executors.isFetching}
        onClick={() => void state.refreshExecutors()}
      >
        {t('inspection.recorder.direct.refreshExecutors')}
      </Button>
    </>
  );
}

function ExecutorEvidence({ executors }: Pick<DirectRecordingView, 'executors'>) {
  const { t } = useTranslation();
  if (executors.isFetching) return <p role="status">{t('inspection.recorder.direct.checkingExecutors')}</p>;
  if (executors.isError) return <p role="alert">{t('inspection.recorder.direct.executorsFailed')}</p>;
  return (executors.data ?? [])
    .filter(value => !value.ready)
    .map(value => {
      const reason = recordingExecutorReason(value.reasonCode);
      return (
        <p role="status" key={value.collectorIdentity}>
          {value.collectorIdentity}: {t(reason.key, { code: reason.code })}
        </p>
      );
    });
}

export function DirectRecordingCollector({ id, state }: { id: string; state: DirectRecordingView }) {
  const { t } = useTranslation();
  return (
    <>
      <label htmlFor={id}>{t('inspection.recorder.direct.collector')}</label>
      <Select<string>
        id={id}
        aria-label={t('inspection.recorder.direct.collector')}
        loading={state.executors.isFetching}
        value={state.executors.isFetching || state.executors.isError ? null : state.collector || null}
        disabled={state.pending || state.retained}
        onChange={value => state.setCollector(value)}
        options={(state.executors.isFetching || state.executors.isError ? [] : (state.executors.data ?? [])).map(
          value => ({
            value: value.collectorIdentity,
            label: t(
              value.ready
                ? 'inspection.recorder.direct.localExecutor'
                : 'inspection.recorder.direct.executorUnavailable',
              { id: value.collectorIdentity }
            ),
            disabled: !value.ready
          })
        )}
      />
    </>
  );
}
