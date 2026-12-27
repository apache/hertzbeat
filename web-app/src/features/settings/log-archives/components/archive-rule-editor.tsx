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

import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined } from '@ant-design/icons';
import { Button, Input } from 'antd';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OperationalFormActions } from '@/shared/operational-page';
import type { ArchiveRule } from '../model/log-archive-policy';
import styles from './log-archives.module.css';

type Props = {
  rules: ArchiveRule[];
  configured: boolean;
  saving: boolean;
  stale: boolean;
  cancel: () => void;
  save: (rules: ArchiveRule[]) => void;
};

export function ArchiveRuleEditor({ rules, configured, saving, stale, cancel, save }: Props) {
  const { t } = useTranslation();
  const nextId = useRef(rules.length);
  const [items, setItems] = useState(() => rules.map((rule, id) => ({ ...rule, id })));
  const edited = items.map(({ name, query }) => ({ name, query }));
  const changed =
    edited.length !== rules.length || edited.some((v, i) => v.name !== rules[i]?.name || v.query !== rules[i]?.query);
  const names = edited.map(item => item.name).filter(Boolean);
  const duplicate = new Set(names).size !== names.length;
  const canSave = changed && !saving && !stale && !duplicate && (configured || !items.length);
  const patch = (id: number, change: Partial<ArchiveRule>) =>
    setItems(current => current.map(item => (item.id === id ? { ...item, ...change } : item)));
  const move = (index: number, to: number) =>
    setItems(current => {
      const result = [...current];
      result.splice(to, 0, ...result.splice(index, 1));
      return result;
    });
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        if (canSave) save(edited);
      }}
    >
      <p>{t('logArchives.orderHelp')}</p>
      <fieldset className={styles.fields} disabled={saving}>
        {items.map((item, index) => (
          <RuleFields
            key={item.id}
            item={item}
            index={index}
            last={index + 1 === items.length}
            update={change => patch(item.id, change)}
            shift={delta => move(index, index + delta)}
            remove={() => setItems(current => current.filter(rule => rule.id !== item.id))}
          />
        ))}
        <Button
          disabled={!configured || items.length >= 32 || saving}
          onClick={() => {
            const id = nextId.current++;
            setItems(current => [...current, { id, name: '', query: '' }]);
          }}
        >
          {t('logArchives.add')}
        </Button>
      </fieldset>
      {duplicate && <p role="alert">{t('logArchives.duplicate')}</p>}
      <OperationalFormActions>
        <Button disabled={saving} onClick={cancel}>
          {t('common.cancel')}
        </Button>
        <Button type="primary" htmlType="submit" loading={saving} disabled={!canSave}>
          {t('common.save')}
        </Button>
      </OperationalFormActions>
    </form>
  );
}

function RuleFields({
  item,
  index,
  last,
  update,
  shift,
  remove
}: {
  item: ArchiveRule;
  index: number;
  last: boolean;
  update: (change: Partial<ArchiveRule>) => void;
  shift: (delta: number) => void;
  remove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.editRow}>
      <label>
        {t('logArchives.name')}
        <Input
          value={item.name}
          required
          maxLength={48}
          pattern="[a-z0-9]([a-z0-9_]|-){0,47}"
          title={t('logArchives.nameFormat')}
          onChange={e => update({ name: e.target.value })}
        />
      </label>
      <label>
        {t('logArchives.filter')}
        <Input value={item.query} required maxLength={1024} onChange={e => update({ query: e.target.value })} />
      </label>
      <div className={styles.buttons}>
        <Button
          icon={<ArrowUpOutlined />}
          aria-label={t('logArchives.moveUp', { n: index + 1 })}
          disabled={index === 0}
          onClick={() => shift(-1)}
        />
        <Button
          icon={<ArrowDownOutlined />}
          aria-label={t('logArchives.moveDown', { n: index + 1 })}
          disabled={last}
          onClick={() => shift(1)}
        />
        <Button icon={<DeleteOutlined />} aria-label={t('logArchives.remove', { n: index + 1 })} onClick={remove} />
      </div>
    </div>
  );
}
