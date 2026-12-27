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

import { Button, Drawer } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FindingSnapshot, ListedLogFinding, PersonalLogFinding } from '../model/log-finding';
import { findingError, useFindingSources, type usePersonalLogFindings } from '../controller/use-log-findings';
import { FindingRow } from './log-finding-row';
import styles from './log-finding-panel.module.css';

type Props = {
  store: ReturnType<typeof usePersonalLogFindings>;
  close: () => void;
  page: number;
  setPage: (page: number) => void;
  capturePage: (() => void) | undefined;
  ask: (cells: FindingSnapshot[]) => void;
};

export function LogFindingPanel({ store, close, page, setPage, capturePage, ask }: Props) {
  const { t } = useTranslation();
  const items = store.list.data?.items ?? [];
  const { entries, selected, select } = useFindingSelection(items);
  return (
    <Drawer placement="left" width="min(440px, 100vw)" title={t('exploreFinding.title')} open onClose={close}>
      <FindingToolbar {...{ capturePage, ask, entries }} listFailed={store.list.isError} />
      {store.list.isError ? (
        <p role="alert">
          {t(findingError(store.list.error))}{' '}
          <Button onClick={() => void store.list.refetch()}>{t('common.retry')}</Button>
        </p>
      ) : !store.list.data ? (
        <p role="status">{t('common.loading')}</p>
      ) : !items.length ? (
        <p role="status">{t('exploreFinding.empty')}</p>
      ) : (
        <ul className={styles.list}>
          {items.map(item => (
            <FindingRow
              key={item.key}
              item={item}
              selected={selected.has(item.key)}
              select={(checked, updated) => select(updated ?? item, checked)}
              store={store}
              close={close}
            />
          ))}
        </ul>
      )}
      {(page > 0 || store.list.data?.hasNext) && (
        <div className={styles.actions}>
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t('common.previousPage')}
          </Button>
          <Button disabled={!store.list.data?.hasNext} onClick={() => setPage(page + 1)}>
            {t('common.nextPage')}
          </Button>
        </div>
      )}
      {store.remove.isError && <p role="alert">{t(findingError(store.remove.error))}</p>}
    </Drawer>
  );
}

function FindingToolbar({
  capturePage,
  ask,
  entries,
  listFailed
}: Pick<Props, 'capturePage' | 'ask'> & {
  entries: Pick<PersonalLogFinding, 'key' | 'revision'>[];
  listFailed: boolean;
}) {
  const { t } = useTranslation();
  const sources = useFindingSources();
  const disabled = listFailed || sources.isPending || entries.length === 0 || entries.length > 24;
  return (
    <div className={styles.actions}>
      <Button disabled={!capturePage} onClick={capturePage}>
        {t('exploreFinding.addQuery')}
      </Button>
      <Button disabled={disabled} onClick={() => sources.mutate(entries, { onSuccess: items => ask(items) })}>
        {t('exploreFinding.askAi')}
      </Button>
      {sources.isError && <p role="alert">{t(findingError(sources.error))}</p>}
    </div>
  );
}

function useFindingSelection(items: ListedLogFinding[]) {
  const [selected, setSelected] = useState(() => new Map<string, number>());
  const changed = items.filter(
    item => selected.has(item.key) && (!item.cell || item.revision > selected.get(item.key)!)
  );
  if (changed.length) {
    const next = new Map(selected);
    for (const item of changed) {
      if (item.cell) next.set(item.key, item.revision);
      else next.delete(item.key);
    }
    setSelected(next);
  }
  const select = (entry: ListedLogFinding, checked: boolean) =>
    setSelected(previous => {
      const next = new Map(previous);
      if (checked && entry.cell) next.set(entry.key, entry.revision);
      else next.delete(entry.key);
      return next;
    });
  return { entries: Array.from(selected, ([key, revision]) => ({ key, revision })), selected, select };
}
