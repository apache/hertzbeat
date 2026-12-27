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

import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { Button, Space, Table, Tabs } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { newRename, newTag, type NormalizationPolicy } from '../model/otlp-normalization';
import type { PolicyRule } from './normalization-rule-editor';
import styles from './normalization-rules.module.css';

export function NormalizationRuleTabs({
  policy,
  disabled,
  edit,
  change,
  overrides,
  onTabChange
}: {
  policy: NormalizationPolicy;
  overrides: ReactNode;
  onTabChange: (key: string) => void;
  disabled: boolean;
  edit: (rule: PolicyRule | undefined) => void;
  change: (policy: NormalizationPolicy) => void;
}) {
  const { t } = useTranslation();
  return (
    <Tabs
      onChange={key => {
        edit(undefined);
        onTabChange(key);
      }}
      items={[
        {
          key: 'renames',
          label: t('otlpNormalization.renames'),
          children: (
            <RuleList
              rules={policy.rules}
              disabled={disabled}
              set={rules => change({ ...policy, rules })}
              edit={edit}
              add={() => edit(newRename())}
            />
          )
        },
        {
          key: 'tags',
          label: t('otlpNormalization.tags'),
          children: (
            <RuleList
              rules={policy.tagRules}
              disabled={disabled}
              set={tagRules => change({ ...policy, tagRules })}
              edit={edit}
              add={() => edit(newTag())}
            />
          )
        },
        { key: 'integrations', label: t('otlpNormalization.integrations.title'), children: overrides }
      ]}
    />
  );
}

type ListProps<Rule extends PolicyRule> = {
  rules: Rule[];
  disabled: boolean;
  set: (next: Rule[]) => void;
  edit: (rule: Rule) => void;
  add: () => void;
};

function RuleList<Rule extends PolicyRule>({ rules, disabled, set, edit, add }: ListProps<Rule>) {
  const { t } = useTranslation();
  function move(index: number, offset: number) {
    const next = [...rules];
    const selected = next[index];
    const other = next[index + offset];
    if (!selected || !other) return;
    next[index] = other;
    next[index + offset] = selected;
    set(next);
  }
  return (
    <Space direction="vertical" size={8} className={styles.ruleList ?? ''}>
      <Button onClick={add} disabled={disabled || rules.length >= 100}>
        {t('otlpNormalization.add')}
      </Button>
      {rules.length > 0 && (
        <Table
          size="small"
          rowKey="id"
          dataSource={rules}
          pagination={false}
          columns={[
            {
              title: t('otlpNormalization.rule'),
              render: (_: unknown, rule: Rule) => <RuleSummary rule={rule} />
            },
            {
              title: t('common.actions'),
              render: (_: unknown, rule: Rule, index: number) => (
                <Space wrap size={2}>
                  <OrderButton up disabled={disabled || index === 0} move={() => move(index, -1)} />
                  <OrderButton disabled={disabled || index === rules.length - 1} move={() => move(index, 1)} />
                  <Button type="text" size="small" disabled={disabled} onClick={() => edit(rule)}>
                    {t('common.edit')}
                  </Button>
                  <Button
                    type="text"
                    size="small"
                    disabled={disabled}
                    onClick={() => set(rules.filter(item => item.id !== rule.id))}
                  >
                    {t('otlpNormalization.remove')}
                  </Button>
                </Space>
              )
            }
          ]}
        />
      )}
    </Space>
  );
}

function RuleSummary({ rule }: { rule: PolicyRule }) {
  const { t } = useTranslation();
  const dimensions = [rule.selector?.service, rule.selector?.namespace, rule.selector?.environment].filter(Boolean);
  return (
    <div className={styles.ruleSummary}>
      {'kind' in rule ? (
        <>
          <span>{t('otlpNormalization.kind.' + rule.kind)}</span>
          <code>
            {rule.pattern} → {rule.replacement}
          </code>
        </>
      ) : (
        <>
          <code>{rule.key}</code>
          <span>
            {t('otlpNormalization.source.' + rule.source)} · {rule.value}
          </span>
        </>
      )}
      <small className={styles.dimensions}>
        {dimensions.join(' / ')}
        {(!rule.enabled || dimensions.length === 0) && ' '}
        {!rule.enabled && t('otlpNormalization.disabled')}
      </small>
    </div>
  );
}

function OrderButton({ up, disabled, move }: { up?: boolean; disabled: boolean; move: () => void }) {
  const { t } = useTranslation();
  const label = t(up ? 'otlpNormalization.moveUp' : 'otlpNormalization.moveDown');
  return (
    <Button
      type="text"
      size="small"
      aria-label={label}
      title={label}
      disabled={disabled}
      icon={up ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
      onClick={move}
    />
  );
}
