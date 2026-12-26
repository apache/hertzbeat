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

import { Button, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTimeRange } from '@/shared/time';
import type { NormalizationPolicy } from '../model/otlp-normalization';
import { normalizationFailure, useNormalizationPreview } from '../controller/use-normalization-policy';
import { NormalizationPreviewResults } from '../components/normalization-preview-results';
import styles from '../components/normalization-rules.module.css';

type Props = {
  window: { from: number; to: number } | undefined;
  timeZone: string | undefined;
  search: string | undefined;
  environment: string | undefined;
  disabled: boolean;
  policy: NormalizationPolicy;
};

export function NormalizationPreviewPanel({ window, timeZone, search, environment, disabled, policy }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState(search ?? '');
  const [env, setEnv] = useState(environment ?? '');
  const preview = useNormalizationPreview(window);
  const submitted = preview.variables;
  const current =
    submitted && submitted.policy === policy && submitted.search === name && submitted.environment === env;
  const canPreview = Boolean(window) && !disabled && !preview.isPending;
  return (
    <section className={styles.section} aria-label={t('otlpNormalization.preview')}>
      <h3>{t('otlpNormalization.preview')}</h3>
      <p>
        {window
          ? formatShortLocalTimeRange(window.from, window.to, { date: true, timeZone })
          : t('otlpNormalization.missingWindow')}
      </p>
      <form
        className={styles.previewControls}
        onSubmit={event => {
          event.preventDefault();
          if (canPreview) preview.mutate({ search: name, environment: env, policy });
        }}
      >
        <Input
          aria-label={t('otlpNormalization.previewService')}
          placeholder={t('otlpNormalization.previewService')}
          value={name}
          onChange={event => setName(event.target.value)}
          maxLength={128}
          allowClear
        />
        <Input
          aria-label={t('otlpNormalization.previewEnvironment')}
          placeholder={t('otlpNormalization.previewEnvironment')}
          value={env}
          onChange={event => setEnv(event.target.value)}
          maxLength={128}
          allowClear
        />
        <Button htmlType="submit" disabled={!canPreview} loading={preview.isPending}>
          {t('otlpNormalization.runPreview')}
        </Button>
      </form>
      {current && (
        <>
          {preview.isError && <p role="alert">{t('otlpNormalization.' + normalizationFailure(preview.error))}</p>}
          {preview.data && <NormalizationPreviewResults result={preview.data} policy={policy} />}
        </>
      )}
    </section>
  );
}
