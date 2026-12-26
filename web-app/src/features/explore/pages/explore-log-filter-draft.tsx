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

import type { ComponentProps } from 'react';
import { ExploreLogSubqueryDraft } from '../components/explore-log-subquery-authoring';
import { ExploreLogReferenceAuthoring } from '../components/explore-log-reference-authoring';
import { useMetricReferenceAccess, useReferenceTableCatalog } from '../controller/use-metric-reference-tables';
import { readDraftReference, type LogReferenceFilter } from '../model/explore-log-reference-filter';

type Props = ComponentProps<typeof ExploreLogSubqueryDraft>;

export function ExploreLogFilterDraft(props: Props) {
  const draft = props.submission.draft;
  const value = draft.signal === 'logs' && readDraftReference(draft.logSubquery);
  return value ? <ReferenceDraft {...props} value={value} /> : <ExploreLogSubqueryDraft {...props} />;
}

function ReferenceDraft({ value, fields, submission, t }: Props & { value: LogReferenceFilter }) {
  const access = useMetricReferenceAccess();
  const { list, selected } = useReferenceTableCatalog(value.reference.table, access);
  const tables = list.data?.pages.flatMap(page => page.items) ?? [];
  return (
    <ExploreLogReferenceAuthoring
      value={value}
      fields={fields ?? []}
      t={t}
      tables={tables}
      columns={selected.data?.columns ?? []}
      loading={list.isFetching || selected.isFetching}
      unavailable={list.isError || selected.isError}
      invalid={Boolean(submission.errors.logSubquery)}
      more={list.hasNextPage ? () => void list.fetchNextPage() : undefined}
      onChange={next => submission.updateField({ field: 'logSubquery', value: JSON.stringify(next) })}
      remove={() => submission.updateField({ field: 'logSubquery', value: undefined })}
    />
  );
}
