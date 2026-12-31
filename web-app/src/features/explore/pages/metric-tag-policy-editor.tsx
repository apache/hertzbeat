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

import { Button } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { tagProposal, type TagEstimate, type TagPolicy } from '../model/metric-tag-policy';
import { MetricTagEstimateTable } from '../components/metric-tag-estimate-table';
import styles from '../components/metric-inventory-table.module.css';
import { useMetricTagActions } from '../controller/use-metric-tag-policy';

type Mode = TagPolicy['mode'] | 'restore';
type Props = { base: TagEstimate; window: ExactTimeWindow; setSaved: (saved: boolean) => void };

export function MetricTagPolicyEditor({ base, window, setSaved }: Props) {
  const { t } = useTranslation();
  const { mode, setMode, tags, setTags } = useTagSelection(base);
  const { preview, apply, errorKey } = useMetricTagActions(() => setSaved(true));
  const selected = selectedPolicy(mode, tags);
  const draft = tagProposal(
    base.rows.map(row => row.metric),
    window,
    selected
  );
  const clear = () => {
    setSaved(false);
    preview.reset();
    apply.reset();
  };
  const busy = preview.isPending || apply.isPending;
  return (
    <>
      <TagFields base={base} mode={mode} tags={tags} busy={busy} onEdit={clear} setMode={setMode} setTags={setTags} />
      <MetricTagEstimateTable estimate={preview.data ?? base} preview={Boolean(preview.data)} />
      {errorKey && <p role="alert">{t(errorKey)}</p>}
      {preview.data && !preview.data.applicable && <p role="status">{t('explore.tagPolicy.noChange')}</p>}
      <div className={styles.controls}>
        <Button
          loading={preview.isPending}
          disabled={busy}
          onClick={() => {
            clear();
            preview.mutate(draft);
          }}
        >
          {t('explore.tagPolicy.estimate')}
        </Button>
        <Button
          type="primary"
          loading={apply.isPending}
          disabled={busy || !preview.data?.applicable || Boolean(errorKey)}
          onClick={() => apply.mutate({ proposal: draft, receipt: preview.data!.receipt })}
        >
          {t('explore.tagPolicy.apply')}
        </Button>
      </div>
    </>
  );
}

function selectedPolicy(mode: Mode, tags: string[]) {
  return mode === 'restore' ? null : { mode, tags: mode === 'all' ? [] : tags };
}

function useTagSelection(base: TagEstimate) {
  const first = base.rows[0]!.policy;
  const common = base.rows.every(row => JSON.stringify(row.policy) === JSON.stringify(first));
  const [mode, setMode] = useState<Mode>(common && first.mode !== 'all' ? first.mode : 'exclude');
  const [tags, setTags] = useState<string[]>(common ? first.tags : []);
  return { mode, setMode, tags, setTags };
}

type Fields = {
  base: TagEstimate;
  mode: Mode;
  tags: string[];
  busy: boolean;
  onEdit: () => void;
  setMode: (mode: Mode) => void;
  setTags: (tags: string[]) => void;
};

function TagFields({ base, mode, tags, busy, onEdit, setMode, setTags }: Fields) {
  const { t } = useTranslation();
  return (
    <fieldset disabled={busy} className={styles.tagFields} onChange={onEdit}>
      <legend>{t('explore.tagPolicy.policy')}</legend>
      <span>{t('explore.tagPolicy.required')}</span>{' '}
      <select
        aria-label={t('explore.tagPolicy.policy')}
        value={mode}
        onChange={e => {
          setMode(e.target.value as Mode);
        }}
      >
        {(['exclude', 'include', 'all', 'restore'] as const).map(m => (
          <option key={m} value={m} disabled={m === 'restore' && base.rows.some(row => !row.previous)}>
            {t('explore.tagPolicy.' + m)}
          </option>
        ))}
      </select>
      {(mode === 'include' || mode === 'exclude') && <TagChoices base={base} tags={tags} change={setTags} />}
    </fieldset>
  );
}

function TagChoices({ base, tags, change }: { base: TagEstimate; tags: string[]; change: (keys: string[]) => void }) {
  const keys = [...new Set(base.rows.flatMap(row => [...row.editableTags, ...row.policy.tags]))].sort();
  return (
    <div className={styles.choices}>
      {keys.map(key => (
        <label key={key}>
          <input
            type="checkbox"
            checked={tags.includes(key)}
            onChange={e => change(e.target.checked ? [...tags, key].sort() : tags.filter(tag => tag !== key))}
          />
          {key}
        </label>
      ))}
    </div>
  );
}
