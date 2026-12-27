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

import { Checkbox, Input, Select } from 'antd';
import type { TFunction } from 'i18next';

import { traceHttpStatusFilter, traceHttpStatusOptions, withTraceHttpStatus } from '../model/trace-http-status-filter';
import { readTraceView } from '../model/explore-trace-view';
import { TRACE_SPAN_SCOPES } from '../model/explore-parity-filter-model';
import type { ExploreSubmissionViewModel, TraceExploreSubmissionDraft } from '../model/explore-submission-model';
import { ExploreFilterField } from './explore-filter-field';
import { ExploreQueryField } from './explore-query-field';

type Props = Pick<ExploreSubmissionViewModel, 'errors' | 'updateField'> & {
  draft: TraceExploreSubmissionDraft;
  appliedTraceView?: string | undefined;
  t: TFunction;
};

export function ExploreTraceEssentialFilters({ draft, errors, t, updateField, appliedTraceView }: Props) {
  const spans = readTraceView(appliedTraceView)?.population === 'matched_spans';
  return (
    <>
      <TraceStatusField draft={draft} updateField={updateField} t={t} />
      {(['minDurationMs', 'maxDurationMs'] as const).map(field => {
        const minimum = field === 'minDurationMs';
        const label = t(minimum ? 'exploreTrace.minDuration' : 'exploreTrace.maxDuration');
        const id = minimum ? 'explore-min-duration' : 'explore-max-duration';
        const error = errors[field];
        return (
          <ExploreQueryField key={field} label={label}>
            <ExploreFilterField id={id} error={error} t={t}>
              <Input
                id={id}
                aria-label={label}
                placeholder={label}
                inputMode="numeric"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? id + '-error' : undefined}
                status={error ? 'error' : ''}
                value={draft[field]}
                onChange={event => updateField({ field, value: event.target.value })}
              />
            </ExploreFilterField>
          </ExploreQueryField>
        );
      })}
      <ExploreQueryField label={t('exploreTrace.sort.label')}>
        <Select
          aria-label={t('exploreTrace.sort.label')}
          value={draft.sort}
          options={['newest', 'duration_desc'].map(value => ({
            value,
            label: t(`exploreTrace.sort.${value === 'duration_desc' && spans ? 'spanDuration' : value}`)
          }))}
          onChange={value => updateField({ field: 'sort', value })}
        />
      </ExploreQueryField>
      <Checkbox
        checked={draft.errorOnly}
        onChange={event => updateField({ field: 'errorOnly', value: event.target.checked })}
      >
        {t(spans ? 'exploreTrace.errorSpansOnly' : 'exploreTrace.errorTracesOnly')}
      </Checkbox>
    </>
  );
}

function TraceStatusField({ draft, updateField, t }: Pick<Props, 'draft' | 'updateField' | 't'>) {
  const http = traceHttpStatusFilter(draft.attributeFilter);
  return (
    <ExploreQueryField label={t('exploreTrace.httpStatus')}>
      <Select
        id="explore-trace-status"
        aria-label={t('exploreTrace.httpStatus')}
        allowClear
        showSearch
        options={traceHttpStatusOptions}
        value={http.status || undefined}
        onChange={value =>
          updateField({ field: 'attributeFilter', value: withTraceHttpStatus(http.attributes, value ?? '') })
        }
      />
    </ExploreQueryField>
  );
}

export function ExploreTraceFilters({ draft, errors, t, updateField }: Props) {
  const http = traceHttpStatusFilter(draft.attributeFilter);
  return (
    <>
      {(['traceId', 'spanId'] as const).map(field => {
        const label = t(field === 'traceId' ? 'explore.traceId' : 'explore.spanId');
        const id = `explore-trace-${field}`;
        const error = errors[field];
        return (
          <ExploreQueryField key={field} label={label}>
            <ExploreFilterField id={id} error={error} t={t}>
              <Input
                aria-label={label}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined}
                status={error ? 'error' : ''}
                value={draft[field] ?? ''}
                onChange={event => updateField({ field, value: event.target.value })}
              />
            </ExploreFilterField>
          </ExploreQueryField>
        );
      })}
      <ExploreQueryField label={t('exploreLog.resourceFilter')}>
        <Input
          value={draft.resourceFilter}
          onChange={event => updateField({ field: 'resourceFilter', value: event.target.value })}
          placeholder={t('exploreLog.resourceFilter')}
          aria-label={t('exploreLog.resourceFilter')}
        />
      </ExploreQueryField>
      <ExploreQueryField label={t('exploreTrace.attributeFilter')}>
        <Input
          value={http.attributes}
          onChange={event =>
            updateField({ field: 'attributeFilter', value: withTraceHttpStatus(event.target.value, http.status) })
          }
          placeholder={t('exploreTrace.attributeFilter')}
          aria-label={t('exploreTrace.attributeFilter')}
        />
      </ExploreQueryField>
      <TraceScopeFilters draft={draft} errors={errors} t={t} updateField={updateField} />
    </>
  );
}

function TraceScopeFilters({ draft, t, updateField }: Props) {
  return (
    <>
      <ExploreQueryField label={t('exploreTrace.spanScope')}>
        <Select
          aria-label={t('exploreTrace.spanScope')}
          allowClear
          value={draft.spanScope || undefined}
          placeholder={t('exploreTrace.spanScope')}
          options={TRACE_SPAN_SCOPES.map(value => ({
            value,
            label: t(`exploreTrace.spanScopeValues.${value}`)
          }))}
          onChange={value => updateField({ field: 'spanScope', value: value ?? '' })}
        />
      </ExploreQueryField>
      <Checkbox
        checked={draft.hideInternal}
        disabled={draft.source === 'self'}
        onChange={event => updateField({ field: 'hideInternal', value: event.target.checked })}
      >
        {t('exploreTrace.hideInternal')}
      </Checkbox>
    </>
  );
}
