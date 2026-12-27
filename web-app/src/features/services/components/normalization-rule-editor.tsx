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

import { Button, Checkbox, Input, Select, Space } from 'antd';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { renameKinds, tagSources, telemetrySignals, type RenameRule, type TagRule } from '../model/otlp-normalization';
import styles from './normalization-rules.module.css';

export type PolicyRule = RenameRule | TagRule;

export function NormalizationRuleEditor({
  initial,
  apply,
  cancel
}: {
  initial: PolicyRule;
  apply: (rule: PolicyRule) => void;
  cancel: () => void;
}) {
  const { t } = useTranslation();
  const [rule, setRule] = useState(initial);
  const [conditions, setConditions] = useState(
    Object.entries(initial.selector?.tags ?? {}).map(([key, value]) => key + '=' + value)
  );
  const validConditions = conditions.every(text => text.indexOf('=') > 0 && text.indexOf('=') < text.length - 1);
  const validRule =
    'kind' in rule
      ? Boolean(rule.pattern.trim() && rule.replacement.trim())
      : Boolean(rule.key.trim() && rule.value.trim() && rule.signals.length);

  function submit() {
    if (!validRule || !validConditions) return;
    const tags = Object.fromEntries(
      conditions.map(text => [text.slice(0, text.indexOf('=')), text.slice(text.indexOf('=') + 1)])
    );
    apply({ ...rule, selector: { ...rule.selector, tags } });
  }

  return (
    <form
      className={styles.editor}
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      <RuleFields rule={rule} change={setRule} conditions={conditions} changeConditions={setConditions} />
      {!validConditions && <p role="alert">{t('otlpNormalization.conditionInvalid')}</p>}
      <div className={styles.editorActions}>
        <Checkbox checked={rule.enabled} onChange={event => setRule({ ...rule, enabled: event.target.checked })}>
          {t('otlpNormalization.enabled')}
        </Checkbox>
        <Space wrap>
          <Button onClick={cancel}>{t('common.cancel')}</Button>
          <Button type="primary" htmlType="submit" disabled={!validRule || !validConditions}>
            {t('otlpNormalization.applyEdit')}
          </Button>
        </Space>
      </div>
    </form>
  );
}

function RuleFields({
  rule,
  change,
  conditions,
  changeConditions
}: {
  rule: PolicyRule;
  change: (rule: PolicyRule) => void;
  conditions: string[];
  changeConditions: (conditions: string[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.fields}>
      {'kind' in rule ? <RenameFields rule={rule} change={change} /> : <TagFields rule={rule} change={change} />}
      {(['service', 'namespace', 'environment'] as const).map(key => (
        <Field key={key} label={t('otlpNormalization.scope.' + key)}>
          <Input
            value={rule.selector?.[key] ?? ''}
            maxLength={128}
            placeholder={t('otlpNormalization.any')}
            onChange={event => change({ ...rule, selector: { ...rule.selector, [key]: event.target.value || null } })}
          />
        </Field>
      ))}
      <Field label={t('otlpNormalization.conditions')}>
        <Select<string[]>
          aria-label={t('otlpNormalization.conditions')}
          mode="tags"
          value={conditions}
          onChange={changeConditions}
          placeholder={t('otlpNormalization.conditionExample')}
          classNames={{ popup: { root: styles.menu ?? '' } }}
        />
      </Field>
    </div>
  );
}

function RenameFields({ rule, change }: { rule: RenameRule; change: (next: RenameRule) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('otlpNormalization.field')}>
        <Select<RenameRule['kind']>
          aria-label={t('otlpNormalization.field')}
          value={rule.kind}
          options={renameKinds.map(value => ({ value, label: t('otlpNormalization.kind.' + value) }))}
          onChange={kind => change({ ...rule, kind })}
          popupMatchSelectWidth={false}
          classNames={{ popup: { root: styles.menu ?? '' } }}
        />
      </Field>
      <Field label={t('otlpNormalization.pattern')}>
        <Input
          value={rule.pattern}
          maxLength={5000}
          onChange={event => change({ ...rule, pattern: event.target.value })}
        />
      </Field>
      <Field label={t('otlpNormalization.replacement')}>
        <Input
          value={rule.replacement}
          maxLength={5000}
          onChange={event => change({ ...rule, replacement: event.target.value })}
        />
      </Field>
    </>
  );
}

function TagFields({ rule, change }: { rule: TagRule; change: (next: TagRule) => void }) {
  const { t } = useTranslation();
  const sourceLabel = t('otlpNormalization.sourceValue.' + rule.source);
  return (
    <>
      <Field label={t('otlpNormalization.tag')}>
        <Input value={rule.key} maxLength={64} onChange={event => change({ ...rule, key: event.target.value })} />
      </Field>
      <Field label={t('otlpNormalization.valueSource')}>
        <Select<TagRule['source']>
          aria-label={t('otlpNormalization.valueSource')}
          value={rule.source}
          options={tagSources.map(value => ({ value, label: t('otlpNormalization.source.' + value) }))}
          onChange={source => change({ ...rule, source, value: '' })}
          popupMatchSelectWidth={false}
          classNames={{ popup: { root: styles.menu ?? '' } }}
        />
      </Field>
      <Field label={sourceLabel}>
        <Input value={rule.value} maxLength={256} onChange={event => change({ ...rule, value: event.target.value })} />
      </Field>
      <Field label={t('otlpNormalization.signals')}>
        <Select<TagRule['signals']>
          mode="multiple"
          aria-label={t('otlpNormalization.signals')}
          value={rule.signals}
          options={telemetrySignals.map(value => ({ value, label: t('otlpNormalization.signal.' + value) }))}
          onChange={signals => change({ ...rule, signals })}
          popupMatchSelectWidth={false}
          classNames={{ popup: { root: styles.menu ?? '' } }}
        />
      </Field>
    </>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      {children}
    </label>
  );
}
