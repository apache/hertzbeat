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

import { Button, Checkbox } from 'antd';
import { useDashboardActionTargets } from '../runtime/use-dashboard-action-targets';
import { ActionFields } from './dashboard-action-fields';
import { useTranslation } from 'react-i18next';
import type { PanelEditorProps } from '../model/signal-dashboard-view-model';
import type { DashboardActions, DashboardHttpAction } from '../model/dashboard-http-action';
import styles from './signal-dashboard.module.css';

export function DashboardActionSettings(props: PanelEditorProps & { scope: string }) {
  const { t } = useTranslation();
  const { document, panelId, disabled, update } = props;
  const panel = document.spec.panels[panelId]!;
  const plugin = panel.spec.plugin;
  if (!['LogsTable', 'TraceTable', 'Table'].includes(plugin.kind)) return null;
  const spec = plugin.spec as { actions?: DashboardActions; selection?: { enabled?: boolean } };
  const change = (value: Partial<typeof spec>) => {
    const next = structuredClone(document);
    Object.assign(next.spec.panels[panelId]!.spec.plugin.spec, value);
    update(next);
  };
  return (
    <details>
      <summary>{t('signalDashboard.rowActions')}</summary>
      <div className={styles.fields}>
        <Checkbox
          disabled={disabled}
          checked={!!spec.selection?.enabled}
          onChange={e => change({ selection: { ...spec.selection, enabled: e.target.checked } })}
        >
          {t('signalDashboard.selectRows')}
        </Checkbox>
        <ActionList
          scope={props.scope}
          disabled={disabled}
          actions={spec.actions ?? { enabled: true, actionsList: [] }}
          change={actions => change({ actions, selection: { ...spec.selection, enabled: true } })}
        />
      </div>
    </details>
  );
}

type ListProps = {
  scope: string;
  disabled: boolean;
  actions: DashboardActions;
  change: (next: DashboardActions) => void;
};
function ActionList({ scope, disabled, actions, change }: ListProps) {
  const { t } = useTranslation();
  const targets = useDashboardActionTargets(scope);
  const first = targets.data?.[0];
  const replace = (index: number, action: DashboardHttpAction) =>
    change({ ...actions, actionsList: actions.actionsList.map((v, i) => (i === index ? action : v)) });
  return (
    <>
      {actions.actionsList.map((action, index) => (
        <ActionFields
          key={index}
          action={action}
          targets={targets.data ?? []}
          disabled={disabled}
          change={value => replace(index, value)}
          remove={() => change({ ...actions, actionsList: actions.actionsList.filter((_, i) => i !== index) })}
        />
      ))}
      {targets.isError && <span role="alert">{t('signalDashboard.targetsFailed')}</span>}
      {targets.isSuccess && !first && <span role="status">{t('signalDashboard.noTargets')}</span>}
      <Button
        disabled={disabled || !first || actions.actionsList.length >= 16}
        onClick={() => {
          if (first)
            change({
              ...actions,
              enabled: true,
              actionsList: [
                ...actions.actionsList,
                {
                  type: 'webhook',
                  name: t('signalDashboard.httpAction'),
                  url: first.url,
                  method: (first.methods[0] ?? 'GET') as DashboardHttpAction['method'],
                  batchMode: 'individual',
                  contentType: 'none'
                }
              ]
            });
        }}
      >
        {t('signalDashboard.addAction')}
      </Button>
    </>
  );
}
