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

import { dashboardGrids } from '@/platform/perses';
import { InputNumber, Select, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PanelEditorProps as LayoutProps } from '../model/signal-dashboard-view-model';
import { panelGroup, moveDashboardPanel, updateDashboardLayout } from '../model/signal-dashboard-authoring';
import type { TFunction } from 'i18next';
import styles from './signal-dashboard.module.css';
export function DashboardLayoutControls({ document, panelId, update, disabled }: LayoutProps) {
  const { t } = useTranslation();
  const [invalid, setInvalid] = useState(false);
  const group = panelGroup(document, panelId);
  const index = dashboardGrids(document.spec.layouts)[group]!.items.findIndex(
    item => item.content.$ref === '#/spec/panels/' + panelId
  );
  const item = dashboardGrids(document.spec.layouts)[group]!.items[index]!;
  return (
    <fieldset className={styles.layoutFields} disabled={disabled}>
      <legend>{t('signalDashboard.layout')}</legend>
      <GroupSelect document={document} panelId={panelId} update={update} group={group} disabled={disabled} />
      <RepeatControls
        document={document}
        panelId={panelId}
        update={update}
        disabled={disabled}
        group={group}
        index={index}
      />
      {invalid && (
        <Typography.Paragraph type="danger" role="alert">
          {t('signalDashboard.invalidLayout')}
        </Typography.Paragraph>
      )}
      {(['x', 'y', 'width', 'height'] as const).map(field => (
        <label key={field}>
          {t('signalDashboard.' + field)}
          <InputNumber
            disabled={disabled}
            aria-label={t('signalDashboard.' + field)}
            value={item[field]}
            min={field === 'width' || field === 'height' ? 1 : 0}
            max={field === 'y' ? 1000 : field === 'height' ? 100 : field === 'x' ? 23 : 24}
            onChange={value => {
              if (value == null) return;
              const items = structuredClone(dashboardGrids(document.spec.layouts)[group]!.items);
              items[index]![field] = value;
              try {
                update(updateDashboardLayout(document, items, group));
                setInvalid(false);
              } catch {
                setInvalid(true);
              }
            }}
          />
        </label>
      ))}
    </fieldset>
  );
}

function GroupSelect({ document, panelId, update, group, disabled }: LayoutProps & { group: number }) {
  const { t } = useTranslation();
  return dashboardGrids(document.spec.layouts).length > 1 ? (
    <label>
      {t('signalDashboard.panelGroup')}
      <Select
        disabled={disabled}
        aria-label={t('signalDashboard.panelGroup')}
        value={group}
        options={dashboardGrids(document.spec.layouts).map((layout, i) => ({
          value: i,
          label: layout.display?.title ?? t('signalDashboard.groupName', { count: i + 1 })
        }))}
        onChange={to => update(moveDashboardPanel(document, panelId, to))}
      />
    </label>
  ) : null;
}

function RepeatControls({ document, update, disabled, group, index }: LayoutProps & { group: number; index: number }) {
  const { t } = useTranslation();
  const item = dashboardGrids(document.spec.layouts)[group]!.items[index]!;
  const change = (repeat: typeof item.repeatVariable) => {
    const next = structuredClone(document);
    const target = dashboardGrids(next.spec.layouts)[group]!.items[index]!;
    if (repeat) target.repeatVariable = repeat;
    else delete target.repeatVariable;
    update(next);
  };
  return (
    <>
      {document.spec.variables.length > 0 && (
        <label>
          {t('signalDashboard.repeatBy')}
          <Select
            allowClear
            disabled={disabled}
            value={item.repeatVariable?.value}
            options={variableOptions(document, t)}
            onChange={v => change(v ? { ...item.repeatVariable, value: v } : undefined)}
          />
        </label>
      )}
      {item.repeatVariable && (
        <>
          <label>
            {t('signalDashboard.direction')}
            <Select
              disabled={disabled}
              value={item.repeatVariable.alignment ?? 'horizontal'}
              options={(['vertical', 'horizontal'] as const).map(value => ({
                value,
                label: t('signalDashboard.' + value)
              }))}
              onChange={alignment => change({ ...item.repeatVariable!, alignment })}
            />
          </label>
          <label>
            {t('signalDashboard.maxPer')}
            <InputNumber
              min={1}
              max={24}
              precision={0}
              disabled={disabled}
              value={item.repeatVariable.maxPer ?? null}
              onChange={count => {
                const repeat = { ...item.repeatVariable! };
                if (count) repeat.maxPer = count;
                else delete repeat.maxPer;
                change(repeat);
              }}
            />
          </label>
        </>
      )}
    </>
  );
}

function variableOptions(document: LayoutProps['document'], t: TFunction) {
  return document.spec.variables.map(({ spec }) => ({ value: spec.name, label: t('signalDashboard.' + spec.name) }));
}
