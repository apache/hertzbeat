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

import { CopyOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HertzBeatTraceGanttQueryOutcome } from '@/platform/perses';
import { OtlpAttributeSection } from './otlp-attribute-list';
import { useEvidenceCopy } from './explore-evidence-copy';
import styles from './explore-investigation-trace.module.css';

type Span = NonNullable<Extract<HertzBeatTraceGanttQueryOutcome, { state: 'ready' }>['data']['spans']>[number];

function SpanFields({ span }: { span: Span }) {
  const { t } = useTranslation();
  return (
    <div className={styles.selectedSpan}>
      <OtlpAttributeSection
        title={t('exploreInvestigation.trace.fields')}
        value={{
          [t('explore.serviceName')]: fieldValue(span.serviceName),
          [t('explore.spanId')]: fieldValue(span.spanId),
          [t('exploreInvestigation.trace.parentSpanId')]: fieldValue(span.parentSpanId),
          [t('exploreTrace.status')]: fieldValue(span.status),
          [t('exploreTrace.kind')]: fieldValue(span.spanKind),
          [t('exploreTrace.scope')]: fieldValue(span.scopeName)
        }}
      />
      {
        <>
          <OtlpAttributeSection title={t('exploreTrace.spanAttributes')} value={span.spanAttributes ?? undefined} />
          <OtlpAttributeSection
            title={t('exploreTrace.resourceAttributes')}
            value={span.resourceAttributes ?? undefined}
          />
          {span.events?.length ? (
            <OtlpAttributeSection title={t('exploreInvestigation.trace.events')} value={{ events: span.events }} />
          ) : null}
          {span.links?.length ? (
            <OtlpAttributeSection title={t('exploreInvestigation.trace.links')} value={{ links: span.links }} />
          ) : null}
        </>
      }
    </div>
  );
}

function fieldValue(value: string | null | undefined) {
  return value ?? '—';
}

export function SpanAttributeDetails({ span, evidenceCurrent }: { span: Span; evidenceCurrent: boolean }) {
  const { t } = useTranslation();
  const [json, setJson] = useState(false);
  const serialized = JSON.stringify(span, null, 2);
  return (
    <>
      <div className={styles.attributeActions}>
        <Button aria-pressed={json} onClick={() => setJson(value => !value)}>
          {json ? t('exploreInvestigation.trace.fields') : 'JSON'}
        </Button>
        <SpanCopyButton serialized={serialized} disabled={!evidenceCurrent} />
      </div>
      {json ? <pre className={styles.spanJson}>{serialized}</pre> : <SpanFields span={span} />}
    </>
  );
}

export function SpanCopyButton({ serialized, disabled }: { serialized: string; disabled: boolean }) {
  const { t } = useTranslation();
  const copy = useEvidenceCopy(serialized);
  const label = t('exploreInvestigation.trace.copySpan');
  return (
    <>
      <Button
        disabled={disabled}
        onClick={() => void copy.copy()}
        aria-label={label}
        title={label}
        icon={<CopyOutlined />}
      />
      <span role="status" aria-live="polite" aria-atomic="true">
        {!disabled && copy.status !== 'idle' && (
          <span key={copy.sequence}>
            {t(
              copy.status === 'copied'
                ? 'exploreInvestigation.trace.copySuccess'
                : 'exploreInvestigation.trace.copyFailed'
            )}
          </span>
        )}
      </span>
    </>
  );
}
