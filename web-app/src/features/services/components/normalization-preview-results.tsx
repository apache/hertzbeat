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

import { Checkbox, Table } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NormalizationEndpoint, NormalizationPolicy, NormalizationPreview } from '../model/otlp-normalization';
import styles from './normalization-rules.module.css';

export function NormalizationPreviewResults({
  result,
  policy
}: {
  result: NormalizationPreview;
  policy: NormalizationPolicy;
}) {
  const { t } = useTranslation();
  const [changedOnly, setChangedOnly] = useState(false);
  return (
    <>
      <p role="status">
        {t('otlpNormalization.sampleCounts', {
          services: result.before.services,
          nextServices: result.after.services,
          resources: result.before.resources,
          nextResources: result.after.resources
        })}
      </p>
      <p>{t('otlpNormalization.sampleSignalScope')}</p>
      {result.truncated && <p>{t('otlpNormalization.sampleLimit')}</p>}
      <Checkbox checked={changedOnly} onChange={event => setChangedOnly(event.target.checked)}>
        {t('otlpNormalization.changedOnly')}
      </Checkbox>
      <PreviewTable result={result} changedOnly={changedOnly} policy={policy} />
    </>
  );
}

type Impact = NormalizationPreview['rows'][number];
function PreviewTable({
  result,
  changedOnly,
  policy
}: {
  result: NormalizationPreview;
  changedOnly: boolean;
  policy: NormalizationPolicy;
}) {
  const { t } = useTranslation();
  const patterns = new Map(policy.rules.map(rule => [rule.id, rule.pattern]));
  const rows = changedOnly ? result.rows.filter(row => row.changes.length > 0 || row.tags.length > 0) : result.rows;
  return (
    <Table<Impact>
      size="small"
      className={styles.previewResult ?? ''}
      dataSource={rows}
      rowKey={row => JSON.stringify([row.input, row.output, row.changes, row.tags])}
      pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
      columns={[
        { title: t('otlpNormalization.before'), render: (_: unknown, row) => <Endpoint endpoint={row.input} /> },
        { title: t('otlpNormalization.after'), render: (_: unknown, row) => <Endpoint endpoint={row.output} /> },
        {
          title: t('otlpNormalization.evidence'),
          render: (_: unknown, row) => <Evidence row={row} patterns={patterns} />
        }
      ]}
    />
  );
}

function Endpoint({ endpoint }: { endpoint: NormalizationEndpoint }) {
  const { t } = useTranslation();
  return (
    <div className={styles.endpoint}>
      <strong>{endpoint.service}</strong>
      <small className={styles.dimensions}>
        {[endpoint.namespace, endpoint.environment].filter(Boolean).join(' / ') || t('otlpNormalization.unreported')}
      </small>
      {endpoint.resource && <code>{endpoint.resource}</code>}
    </div>
  );
}

function Evidence({ row, patterns }: { row: Impact; patterns: ReadonlyMap<string, string> }) {
  const { t } = useTranslation();
  return (
    <div className={styles.provenance}>
      <small>{row.signals.map(signal => t('otlpNormalization.signal.' + signal.toUpperCase())).join(' · ')}</small>
      {row.changes.map(change => (
        <small key={change.field}>
          {t('otlpNormalization.kind.' + change.field)} · {patterns.get(change.ruleId) ?? change.ruleId}
        </small>
      ))}
      {row.tags.map(tag => (
        <span key={tag.key}>
          <code>
            {tag.key}={tag.value}
          </code>
          <small> · {t('otlpNormalization.source.' + tag.source)}</small>
        </span>
      ))}
    </div>
  );
}
