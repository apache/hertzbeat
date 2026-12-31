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
import { validReferenceGrouping, type MetricReferenceJoin } from '@/shared/query-context/metric-reference-join';
import {
  useMetricReferenceAccess,
  useMetricReferenceTables,
  type ReferenceTable
} from '../controller/use-metric-reference-tables';
import { MetricReferenceModal, type ReferenceDialogProps } from '../components/metric-reference-control';
import { MetricReferenceFields } from '../components/metric-reference-fields';
import { MetricReferenceImport } from '../components/metric-reference-import';
import styles from '../components/explore-metric-plan-editor.module.css';

export function MetricReferenceEditor(props: ReferenceDialogProps) {
  const access = useMetricReferenceAccess();
  return <ReferenceEditor key={access.owner} {...props} access={access} />;
}

function ReferenceEditor({
  row,
  update,
  close,
  access
}: ReferenceDialogProps & { access: ReturnType<typeof useMetricReferenceAccess> }) {
  const { draft, groups, change, imported } = useReferenceDraft(row);
  const catalog = useMetricReferenceTables(draft.table, access, imported);
  const { list, selected, form } = catalog;
  const joined = withDefaultColumn(draft, selected.data);
  const valid = !form && !selected.isError && validDraft(selected.data, joined, row.groupBy);
  function commit(referenceJoin: MetricReferenceJoin | undefined) {
    update({ referenceJoin });
    close();
  }
  return (
    <MetricReferenceModal
      importing={Boolean(form)}
      busy={form?.busy ?? false}
      close={form?.cancel ?? close}
      apply={valid ? () => commit(joined) : undefined}
    >
      {form ? (
        <MetricReferenceImport {...form} />
      ) : (
        <>
          <MetricReferenceFields
            draft={joined}
            groups={groups}
            change={change}
            listed={catalog.names}
            columns={selected.data?.columns}
            loadingTables={list.isFetching}
            loadingColumns={selected.isFetching}
          />
          <ReferenceActions
            catalog={catalog}
            admin={access.admin}
            remove={row.referenceJoin && (() => commit(undefined))}
          />
        </>
      )}
    </MetricReferenceModal>
  );
}

function useReferenceDraft(row: ReferenceDialogProps['row']) {
  const groups = (row.groupBy ?? '')
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean);
  const [draft, change] = useState<MetricReferenceJoin>(
    row.referenceJoin ?? {
      table: '',
      type: 'left',
      field: groups[0] ?? '',
      column: '',
      columns: []
    }
  );
  return { groups, draft, change, imported: (table: ReferenceTable) => change(value => importedDraft(value, table)) };
}

function withDefaultColumn(draft: MetricReferenceJoin, table: ReferenceTable | undefined) {
  return { ...draft, column: draft.column || table?.primaryKey || '' };
}

function importedDraft(draft: MetricReferenceJoin, table: ReferenceTable): MetricReferenceJoin {
  if (table.name !== draft.table) return { ...draft, table: table.name, column: table.primaryKey, columns: [] };
  return {
    ...draft,
    column: table.columns.includes(draft.column) ? draft.column : table.primaryKey,
    columns: draft.columns.filter(name => table.columns.includes(name))
  };
}

function validDraft(table: ReferenceTable | undefined, draft: MetricReferenceJoin, groupBy?: string) {
  return Boolean(
    table?.columns.includes(draft.column) &&
    draft.columns.length &&
    draft.columns.every(name => table.columns.includes(name)) &&
    validReferenceGrouping(draft, groupBy)
  );
}

function ReferenceActions({
  catalog,
  admin,
  remove
}: {
  catalog: ReturnType<typeof useMetricReferenceTables>;
  admin: boolean;
  remove: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const table = catalog.selected.data;
  return (
    <>
      {(catalog.list.isError || catalog.selected.isError) && (
        <p role="alert">{t('explore.referenceTables.unavailable')}</p>
      )}
      <div className={styles.actions}>
        {catalog.list.hasNextPage && (
          <Button
            type="link"
            loading={catalog.list.isFetchingNextPage}
            onClick={() => void catalog.list.fetchNextPage()}
          >
            {t('explore.referenceTables.more')}
          </Button>
        )}
        {admin && (
          <Button type="link" onClick={() => catalog.edit('new')}>
            {t('explore.referenceTables.importCsv')}
          </Button>
        )}
        {admin && table && !catalog.selected.isError && (
          <Button type="link" onClick={() => catalog.edit(table)}>
            {t('explore.referenceTables.replace')}
          </Button>
        )}
        {remove && (
          <Button type="link" onClick={remove}>
            {t('explore.referenceTables.remove')}
          </Button>
        )}
      </div>
    </>
  );
}
