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

import { LogGroupToolbar } from './log-group-toolbar';
import { SignalResultTable } from '@/platform/perses';
import type { RefObject } from 'react';
import { Button } from 'antd';
import type { TFunction } from 'i18next';
import { transactionSelectionKey } from '../model/explore-log-transactions-result';
import { boundaryLabel, observedInstant } from './explore-log-transaction-boundary';
import type { LogTransactionsView } from '../model/explore-log-transactions-view';
import { ExploreInvalidLogFilter } from './explore-invalid-log-filter';
import { transactionCsv } from '../model/explore-log-group-export';
import { LogGroupExport } from './explore-log-group-export';
import { LogTransactionStatus } from './explore-log-transaction-status';
import styles from './explore-log-transactions.module.css';
type Props = {
  load: LogTransactionsView;
  loadAll?: ((data: Data, signal: AbortSignal) => Promise<Data>) | undefined;
  t: TFunction;
  selected: string | undefined;
  onSelect: (identity: string) => void;
  buttons: RefObject<Map<string, HTMLElement>>;
};
export function ExploreLogTransactions({ load, loadAll, t, selected, onSelect, buttons }: Props) {
  const data = load.data;
  if (load.invalidBoundary || load.state !== 'ready' || !data)
    return (
      <>
        <LogGroupToolbar />
        <TransactionFeedback load={load} t={t} />
      </>
    );
  return (
    <section className={styles.result}>
      <LogGroupToolbar
        actions={
          data.items.length > 0 && (
            <LogGroupExport
              {...{ data, t }}
              all={data.truncated ? loadAll : true}
              kind="transactions"
              csv={transactionCsv}
            />
          )
        }
      >
        <TransactionSummary data={data} t={t} />
      </LogGroupToolbar>
      <p>
        {t(data.request.version === 2 ? 'explore.logTransactions.instanceHint' : 'explore.logTransactions.explanation')}
      </p>
      <p>{t('explore.logTransactions.observedHint')}</p>
      <TransactionTable data={data} selected={selected} buttons={buttons} onSelect={onSelect} t={t} />
      <p>
        {t('explore.logTransactions.excluded', {
          other: data.otherExcludedSeedLogCount,
          oversized: data.oversizedSeedLogCount
        })}
      </p>
      {Boolean(data.unboundedSeedLogCount) && (
        <p>{t('explore.logTransactions.unboundedMatches', { count: data.unboundedSeedLogCount })}</p>
      )}
      {data.truncated && (
        <p role="status">
          {t(
            data.request.version === 2
              ? 'explore.logTransactions.instanceTruncated'
              : 'explore.logTransactions.truncated',
            { shown: data.items.length, total: data.transactionCount }
          )}
        </p>
      )}
    </section>
  );
}

function TransactionFeedback({ load, t }: Pick<Props, 'load' | 't'>) {
  if (load.invalidBoundary)
    return (
      <p role="alert">
        {t('explore.logTransactions.invalidBoundary', {
          field: t('explore.logTransactions.' + load.invalidBoundary)
        })}
      </p>
    );
  if (load.state === 'invalid_filter')
    return (
      <ExploreInvalidLogFilter
        invalidFilterReason={load.invalidFilterReason}
        syntaxDiagnostic={load.syntaxDiagnostic}
      />
    );
  return <LogTransactionStatus state={load.state} retry={load.retry} t={t} />;
}

type Data = NonNullable<Props['load']['data']>;
type TableProps = Pick<Props, 'selected' | 'buttons' | 'onSelect' | 't'> & { data: Data };
function TransactionTable({ data, selected, buttons, onSelect, t }: TableProps) {
  if (!data.items.length) return <p role="status">{t('explore.logTransactions.' + emptyReason(data))}</p>;
  const columns = [
    'identity',
    ...(data.request.version === 2 ? ['boundaries'] : []),
    'seedCount',
    'relatedCount',
    'duration',
    'maxSeverity'
  ].map(id => ({ id, label: t('explore.logTransactions.' + id), ...(id === 'boundaries' ? { width: 184 } : {}) }));
  return (
    <div className={styles.scroll}>
      <SignalResultTable tableView={{ id: 'logs.transactions' }} columns={columns}>
        <tbody>
          {data.items.map(row => (
            <TransactionRow
              key={transactionSelectionKey(row)}
              row={row}
              selected={selected}
              buttons={buttons}
              onSelect={onSelect}
              t={t}
            />
          ))}
        </tbody>
      </SignalResultTable>
    </div>
  );
}

function TransactionRow({
  row,
  selected,
  buttons,
  onSelect,
  t
}: Omit<TableProps, 'data'> & { row: Data['items'][number] }) {
  const key = transactionSelectionKey(row);
  const first = observedInstant(row.firstTimeUnixNano);
  return (
    <SignalResultTable.Row aria-selected={selected === key}>
      <td>
        <Button
          type="link"
          title={row.instance ? row.instance.id : JSON.stringify(row.identity)}
          ref={node => {
            if (node) buttons.current?.set(key, node);
            else buttons.current?.delete(key);
          }}
          onClick={() => onSelect(key)}
        >
          {JSON.stringify(row.identity)}
        </Button>
      </td>
      {row.instance && (
        <td>
          {boundaryLabel(row, t)}
          <br />
          <time dateTime={first} title={first} aria-label={first}>
            {first.slice(11)}
          </time>
        </td>
      )}
      <td>{row.seedCount.toLocaleString()}</td>
      <td>{row.relatedCount.toLocaleString()}</td>
      <td>
        {(Number(row.durationNanos) / 1_000_000).toLocaleString(undefined, {
          maximumSignificantDigits: 6
        })}{' '}
        ms
      </td>
      <td>{row.maximumSeverity ?? '—'}</td>
    </SignalResultTable.Row>
  );
}

function TransactionSummary({ data, t }: { data: Data; t: TFunction }) {
  return (
    <>
      <h2>{t('explore.logTransactions.title')}</h2>
      {(
        [data.request.version === 2 ? 'instanceTotal' : 'idTotal', 'seedTotal', 'usableTotal', 'relatedTotal'] as const
      ).map((key, i) => (
        <span key={key}>
          {t('explore.logTransactions.' + key, {
            count: [data.transactionCount, data.seedLogCount, data.usableSeedLogCount, data.relatedLogCount][i]
          })}
        </span>
      ))}
    </>
  );
}

function emptyReason(data: Data) {
  if (data.unboundedSeedLogCount) return 'noBoundaries';
  return data.seedLogCount ? 'noIds' : 'noMatches';
}
