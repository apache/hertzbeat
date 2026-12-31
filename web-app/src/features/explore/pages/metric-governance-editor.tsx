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

import { useState } from 'react';
import { Button, Input } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { MetricGovernancePreview } from '../components/metric-governance-preview';
import styles from '../components/metric-inventory-table.module.css';
import { useMetricGovernance } from '../controller/use-metric-governance';
import type { Capability, GovernanceChange } from '../model/metric-governance';

type Props = { window: ExactTimeWindow; workspace: string; close: () => void };
export function MetricGovernanceEditor({ window, workspace, close }: Props) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<Capability>('percentiles');
  const [setting, setSetting] = useState<GovernanceChange>('enable');
  const [prefix, setPrefix] = useState('');
  const { preview, apply, busy, reset, errorKey } = useMetricGovernance();
  const draft = { kind, setting, prefix, start: window.from, end: window.to };
  const data = preview.data;
  return (
    <section aria-label={t('explore.governance.title')}>
      <div className={styles.controls}>
        <h3>{t('explore.governance.title')}</h3>
        <Button disabled={apply.isPending} onClick={close}>
          {t('common.back')}
        </Button>
      </div>
      <p>
        {t(setting === 'restore' ? 'explore.governance.restoreScope' : 'explore.governance.scope', {
          workspace,
          start: new Date(window.from).toISOString(),
          end: new Date(window.to).toISOString()
        })}
      </p>
      <GovernanceFields {...{ kind, setting, prefix, busy, reset, setKind, setSetting, setPrefix }} />
      <p>{t('explore.governance.' + kind + 'Help')}</p>
      {data && <MetricGovernancePreview data={data} kind={kind} restoring={setting === 'restore'} />}
      {errorKey && <p role="alert">{t('explore.governance.' + errorKey)}</p>}
      {apply.isSuccess && <p role="status">{t('explore.governance.saved')}</p>}
      <div className={styles.controls}>
        <Button
          loading={preview.isPending}
          disabled={busy || !/^[A-Za-z_:][A-Za-z0-9_:]{0,127}$/u.test(prefix)}
          onClick={() => {
            reset();
            preview.mutate(draft);
          }}
        >
          {t('explore.governance.preview')}
        </Button>
        <Button
          type="primary"
          loading={apply.isPending}
          disabled={busy || !data?.applicable || !data.receipt || Boolean(errorKey)}
          onClick={() => {
            if (data?.receipt) apply.mutate({ draft, receipt: data.receipt });
          }}
        >
          {t('explore.governance.apply')}
        </Button>
      </div>
    </section>
  );
}

type Fields = {
  kind: Capability;
  setting: GovernanceChange;
  prefix: string;
  busy: boolean;
  reset: () => void;
  setKind: (kind: Capability) => void;
  setSetting: (setting: GovernanceChange) => void;
  setPrefix: (text: string) => void;
};
function GovernanceFields({ kind, setting, prefix, busy, reset, setKind, setSetting, setPrefix }: Fields) {
  const { t } = useTranslation();
  return (
    <fieldset className={styles.tagFields} disabled={busy} onChange={reset}>
      <div className={styles.controls}>
        <label>
          {t('explore.governance.capability')}{' '}
          <select
            aria-label={t('explore.governance.capability')}
            value={kind}
            onChange={e => setKind(e.target.value as Capability)}
          >
            {(['percentiles', 'historical'] as const).map(k => (
              <option key={k} value={k}>
                {t('explore.governance.' + k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('explore.governance.prefix')}{' '}
          <Input
            aria-label={t('explore.governance.prefix')}
            value={prefix}
            maxLength={128}
            onChange={e => setPrefix(e.target.value)}
          />
        </label>
        <label>
          {t('explore.governance.setting')}{' '}
          <select
            aria-label={t('explore.governance.setting')}
            value={setting}
            onChange={e => setSetting(e.target.value as GovernanceChange)}
          >
            {(['enable', 'disable', 'restore'] as const).map(k => (
              <option key={k} value={k}>
                {t('explore.governance.' + k)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </fieldset>
  );
}
