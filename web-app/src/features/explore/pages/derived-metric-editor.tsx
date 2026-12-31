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

import { Button, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DerivedMetricDraft, DerivedMetricEntry } from '../controller/use-derived-metrics';
import styles from '../components/metric-inventory-table.module.css';

type Props = {
  initial?: DerivedMetricEntry | undefined;
  source?: string | undefined;
  busy: boolean;
  save: (draft: DerivedMetricDraft) => void;
  close: () => void;
};

export function DerivedMetricEditor({ initial, source, busy, save, close }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial?.name.slice('derived.'.length) ?? '');
  const [a, setA] = useState(initial?.definition.a ?? source ?? '');
  const [b, setB] = useState(initial?.definition.b ?? '');
  const [formula, setFormula] = useState(initial?.definition.formula ?? 'a');
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        save({
          name: 'derived.' + name,
          revision: initial?.revision ?? null,
          definition: { a: a.trim(), b: b.trim() || null, formula: formula.trim() }
        });
      }}
    >
      <label>
        {t('explore.derivedMetrics.name')}
        <Input
          prefix="derived."
          required
          pattern="[a-z][a-z0-9_]{0,79}"
          maxLength={80}
          disabled={busy || !!initial}
          value={name}
          onChange={event => setName(event.target.value)}
        />
      </label>
      <label>
        {t('explore.derivedMetrics.first')}
        <Input required maxLength={255} disabled={busy} value={a} onChange={event => setA(event.target.value)} />
      </label>
      <label>
        {t('explore.derivedMetrics.second')}
        <Input maxLength={255} disabled={busy} value={b} onChange={event => setB(event.target.value)} />
      </label>
      <label>
        {t('explore.derivedMetrics.formula')}
        <Input
          required
          maxLength={256}
          disabled={busy}
          value={formula}
          onChange={event => setFormula(event.target.value)}
        />
      </label>
      <p>{t('explore.derivedMetrics.scope')}</p>
      <div className={styles.controls}>
        <Button type="primary" htmlType="submit" aria-label={t('common.save')} aria-busy={busy} loading={busy}>
          {t('common.save')}
        </Button>
        <Button disabled={busy} onClick={close}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}
