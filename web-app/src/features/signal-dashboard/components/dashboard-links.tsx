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

import { Button, Checkbox, Dropdown, Input } from 'antd';
import { LinkOutlined, DeleteOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { validDashboardLink, type PersesLink } from '@/platform/perses';
import type { DashboardVariables } from '../model/signal-dashboard-view-query';
import styles from './signal-dashboard.module.css';

type Links = PersesLink[];
export function DashboardLinksEditor({
  links = [],
  change,
  disabled
}: {
  links?: Links | undefined;
  change: (value: Links) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const patch = (index: number, values: Partial<Links[number]>) =>
    change(links.map((link, i) => (i === index ? { ...link, ...values } : link)));
  return (
    <details>
      <summary>{t('signalDashboard.links')}</summary>
      <div className={styles.fields}>
        {links.map((link, i) => (
          <fieldset key={i} className={styles.fields} disabled={disabled}>
            <label>
              {t('signalDashboard.linkName')}
              <Input maxLength={128} value={link.name ?? ''} onChange={e => patch(i, { name: e.target.value })} />
            </label>
            <label>
              URL
              <Input maxLength={2048} value={link.url} onChange={e => patch(i, { url: e.target.value })} />
            </label>
            <label>
              {t('signalDashboard.tooltip')}
              <Input maxLength={256} value={link.tooltip ?? ''} onChange={e => patch(i, { tooltip: e.target.value })} />
            </label>
            <Checkbox checked={!!link.targetBlank} onChange={e => patch(i, { targetBlank: e.target.checked })}>
              {t('signalDashboard.newWindow')}
            </Checkbox>
            <Checkbox checked={!!link.renderVariables} onChange={e => patch(i, { renderVariables: e.target.checked })}>
              {t('signalDashboard.variables')}
            </Checkbox>
            <Button
              type="text"
              icon={<DeleteOutlined />}
              aria-label={t('common.delete')}
              onClick={() => change(links.filter((_, j) => i !== j))}
            />
          </fieldset>
        ))}
        <Button disabled={disabled || links.length >= 24} onClick={() => change([...links, { url: '' }])}>
          {t('signalDashboard.addLink')}
        </Button>
      </div>
    </details>
  );
}

export function DashboardLinks({ links, variables }: { links?: Links | undefined; variables: DashboardVariables }) {
  const { t } = useTranslation();
  if (!links?.length) return null;
  const items = links.map((link, i) => {
    const url = link.renderVariables
      ? link.url.replace(/\$\{(\w+)\}/gu, (_token, name: keyof DashboardVariables) => {
          const value = variables[name];
          return value === undefined ? _token : encodeURIComponent(Array.isArray(value) ? value.join(',') : value);
        })
      : link.url;
    const usable = validDashboardLink(url) && !url.includes('$' + '{');
    return {
      key: String(i),
      disabled: !usable,
      label: usable ? (
        <a href={url} title={link.tooltip} target={link.targetBlank ? '_blank' : undefined} rel="noopener noreferrer">
          {link.name || url}
        </a>
      ) : (
        link.name || url
      )
    };
  });
  return (
    <Dropdown menu={{ items }} trigger={['click']}>
      <Button data-hb-action="toolbar" size="small" icon={<LinkOutlined />} aria-label={t('signalDashboard.links')} />
    </Dropdown>
  );
}
