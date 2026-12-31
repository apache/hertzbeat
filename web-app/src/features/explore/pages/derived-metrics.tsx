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
import { useDerivedMetrics, type DerivedMetricEntry } from '../controller/use-derived-metrics';
import { RegisteredMetric } from '../components/derived-metric-row';
import { DerivedMetricEditor } from './derived-metric-editor';
import styles from '../components/metric-inventory-table.module.css';

type Props = { workspace: string; source?: string | undefined; select: (name: string) => void; close: () => void };

export function DerivedMetrics({ workspace, source, select, close }: Props) {
  const { t } = useTranslation();
  const [after, cursor] = useState('');
  const [editor, edit] = useState<DerivedMetricEntry | 'new'>();
  const { list, write, remove, errorKey, reload } = useDerivedMetrics(workspace, after, () => {
    edit(undefined);
    cursor('');
  });
  const busy = write.isPending || remove.isPending;
  function reset() {
    write.reset();
    remove.reset();
    edit(undefined);
  }
  return (
    <section aria-label={t('explore.derivedMetrics.title')}>
      <header className={styles.controls}>
        <h3>{t('explore.derivedMetrics.title')}</h3>
        <Button onClick={close} disabled={busy}>
          {t('common.back')}
        </Button>
      </header>
      {errorKey && (
        <p role="alert">
          {t(errorKey)}
          {reload && <Button onClick={reload}>{t('common.refresh')}</Button>}
        </p>
      )}
      {editor ? (
        <DerivedMetricEditor
          initial={editor === 'new' ? undefined : editor}
          source={source}
          busy={busy}
          save={draft => write.mutate(draft)}
          close={reset}
        />
      ) : (
        <RegistryList
          list={list}
          busy={busy}
          after={after}
          cursor={cursor}
          select={select}
          edit={value => {
            reset();
            edit(value);
          }}
          remove={item => remove.mutate(item)}
        />
      )}
    </section>
  );
}

function RegistryList({
  list,
  busy,
  after,
  cursor,
  edit,
  select,
  remove
}: {
  list: ReturnType<typeof useDerivedMetrics>['list'];
  busy: boolean;
  after: string;
  cursor: (after: string) => void;
  edit: (item: DerivedMetricEntry | 'new') => void;
  select: (name: string) => void;
  remove: (item: DerivedMetricEntry) => void;
}) {
  const { t } = useTranslation();
  const next = list.data?.next;
  return (
    <>
      <Button disabled={busy} onClick={() => edit('new')}>
        {t('explore.derivedMetrics.create')}
      </Button>
      {list.isLoading && <p role="status">{t('common.loading')}</p>}
      {list.data?.items.length === 0 && <p>{t('explore.derivedMetrics.empty')}</p>}
      <ul>
        {list.data?.items.map(item => (
          <RegisteredMetric
            key={item.revision}
            name={item.name}
            formula={item.definition.formula}
            busy={busy}
            select={() => select(item.name)}
            edit={() => edit(item)}
            remove={() => remove(item)}
          />
        ))}
      </ul>
      {after && (
        <Button disabled={busy} onClick={() => cursor('')}>
          {t('explore.derivedMetrics.firstPage')}
        </Button>
      )}
      {next && (
        <Button disabled={busy} onClick={() => cursor(next)}>
          {t('common.next')}
        </Button>
      )}
    </>
  );
}
