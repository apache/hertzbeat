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

import { Button, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { dashboardGrids, type HertzBeatDashboardDocument } from '@/platform/perses';
import styles from './signal-dashboard.module.css';

type Props = {
  document: HertzBeatDashboardDocument;
  disabled: boolean;
  update: (next: HertzBeatDashboardDocument) => void;
};
export function DashboardSectionsEditor({ document, disabled, update }: Props) {
  const { t } = useTranslation();
  const edit = (mutate: (doc: HertzBeatDashboardDocument) => void) => {
    const next = structuredClone(document);
    mutate(next);
    update(next);
  };
  const full = dashboardGrids(document.spec.layouts).length >= 24;
  return (
    <details>
      <summary>{t('signalDashboard.layout')}</summary>
      <div className={styles.fields}>
        {document.spec.layouts.map((layout, i) =>
          layout.kind === 'Tabs' ? (
            <TabFields key={i} layout={layout} disabled={disabled} edit={edit} full={full} i={i} />
          ) : (
            document.spec.variables.length > 0 && (
              <label key={i}>
                {(layout.spec.display?.title ?? t('signalDashboard.groupName', { count: i + 1 })) +
                  ' · ' +
                  t('signalDashboard.repeatBy')}
                <Select
                  allowClear
                  value={layout.spec.repeatVariable}
                  disabled={disabled}
                  options={document.spec.variables.map(v => ({
                    value: v.spec.name,
                    label: t('signalDashboard.' + v.spec.name)
                  }))}
                  onChange={v =>
                    edit(doc => {
                      const target = doc.spec.layouts[i];
                      if (target?.kind === 'Grid') {
                        if (v) target.spec.repeatVariable = v;
                        else delete target.spec.repeatVariable;
                      }
                    })
                  }
                />
              </label>
            )
          )
        )}
        <Button
          disabled={disabled || full}
          onClick={() =>
            edit(doc =>
              doc.spec.layouts.push({
                kind: 'Tabs',
                spec: { tabs: [{ name: t('signalDashboard.tabName', { count: 1 }), items: [] }] }
              })
            )
          }
        >
          {t('signalDashboard.addTabs')}
        </Button>
      </div>
    </details>
  );
}

type TabFieldsProps = Pick<Props, 'disabled'> & {
  layout: {
    spec: { tabs: { name: string }[]; display?: { title: string } | undefined; defaultTab?: number | undefined };
  };
  edit: (change: (doc: HertzBeatDashboardDocument) => void) => void;
  full: boolean;
  i: number;
};
function TabFields({ layout, disabled, edit, full, i }: TabFieldsProps) {
  const { t } = useTranslation();
  return (
    <fieldset disabled={disabled} className={styles.fields}>
      <legend>{layout.spec.display?.title ?? t('signalDashboard.tabs')}</legend>
      {layout.spec.tabs.map((tab, j) => (
        <label key={j}>
          {t('signalDashboard.tabName', { count: j + 1 })}
          <Input
            value={tab.name}
            maxLength={128}
            onChange={e =>
              edit(doc => {
                const target = doc.spec.layouts[i];
                if (target?.kind === 'Tabs') target.spec.tabs[j]!.name = e.target.value;
              })
            }
          />
        </label>
      ))}
      <label>
        {t('signalDashboard.defaultTab')}
        <Select
          value={layout.spec.defaultTab ?? 0}
          disabled={disabled}
          options={layout.spec.tabs.map((tab, j) => ({ value: j, label: tab.name }))}
          onChange={j =>
            edit(doc => {
              const target = doc.spec.layouts[i];
              if (target?.kind === 'Tabs') target.spec.defaultTab = j;
            })
          }
        />
      </label>
      <Button
        disabled={disabled || full}
        onClick={() =>
          edit(doc => {
            const target = doc.spec.layouts[i];
            if (target?.kind === 'Tabs')
              target.spec.tabs.push({
                name: t('signalDashboard.tabName', { count: target.spec.tabs.length + 1 }),
                items: []
              });
          })
        }
      >
        {t('signalDashboard.addTab')}
      </Button>
    </fieldset>
  );
}
