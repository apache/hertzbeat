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

import type { LogFacetField } from './explore-log-facets';
import type { LogExploreQuery } from './explore-query';
import type { LogExploreSubmissionDraft } from './explore-submission-types';
import { searchFieldName } from './explore-log-search-authoring';
import { structuredFacetGuard } from './explore-log-structured-facet-guard';
import {
  appendFacetClause,
  editFacetClauses,
  readFacetQuery,
  type FacetEdits,
  type SimpleFacet
} from './explore-log-facet-query';

export { appendFacetClause as appendStructuredClause } from './explore-log-facet-query';

type Action = { selected: boolean; update?: { field: 'query'; value: string }; reason?: 'legacy-value' };
type Selection = { name: string; value: string; matches: (candidate: string) => boolean };
type Query = ReturnType<typeof readFacetQuery>;

function facetClause(name: string, negative: boolean, values: string[]) {
  if (!values.length) return '';
  const literals = values.map(item => '"' + item.replace(/["\\]/gu, '\\$&') + '"');
  const operand = literals.length === 1 ? literals[0] : `(${literals.join(' OR ')})`;
  return `${negative ? '-' : ''}${name}:${operand}`;
}

function removeValue(clauses: SimpleFacet[], { name, matches }: Selection, edits: FacetEdits) {
  for (const clause of clauses) {
    const remaining = clause.values.filter(item => !matches(item));
    if (remaining.length !== clause.values.length) edits.set(clause, facetClause(name, clause.negative, remaining));
  }
}

function replaceWithSingle(query: Query, selection: Selection) {
  const included = query.clauses.filter(clause => !clause.negative);
  const selected =
    included.length > 0 && query.clauses.every(clause => !clause.negative && clause.values.every(selection.matches));
  const edits: FacetEdits = new Map(query.clauses.map(clause => [clause, '']));
  const anchor = included[0] ?? query.clauses[0];
  const replacement = facetClause(selection.name, false, [selection.value]);
  if (!anchor) return { selected, text: appendFacetClause(query.search, replacement, query.tokens) };
  if (!selected) edits.set(anchor, replacement);
  return { selected, text: editFacetClauses(query, edits) };
}

function toggleExclusion(query: Query, excluded: SimpleFacet[], selection: Selection, explicit: boolean) {
  const edits: FacetEdits = new Map();
  removeValue(excluded, selection, edits);
  const blocked = edits.size > 0;
  const selected = explicit ? blocked : !blocked;
  if (!blocked) {
    const first = excluded[0];
    const replacement = facetClause(selection.name, true, [...(first?.values ?? []), selection.value]);
    if (!first) return { selected, text: appendFacetClause(query.search, replacement, query.tokens) };
    edits.set(first, replacement);
  }
  return { selected, text: editFacetClauses(query, edits) };
}

function toggleValue(query: Query, selection: Selection, operator: '=' | '!=') {
  const included = query.clauses.filter(clause => !clause.negative);
  const excluded = query.clauses.filter(clause => clause.negative);
  if (operator === '!=' || !included.length) return toggleExclusion(query, excluded, selection, operator === '!=');
  const edits: FacetEdits = new Map();
  removeValue(excluded, selection, edits);
  const selected = !edits.size && included.every(clause => clause.values.some(selection.matches));
  if (selected) removeValue(included, selection, edits);
  else {
    for (const clause of included) {
      if (!clause.values.some(selection.matches))
        edits.set(clause, facetClause(selection.name, false, [...clause.values, selection.value]));
    }
  }
  return { selected, text: editFacetClauses(query, edits) };
}

export function structuredFacetAction(
  draft: LogExploreSubmissionDraft,
  scope: LogExploreQuery,
  field: LogFacetField | undefined,
  value: string,
  operator: '=' | '!=',
  intent: 'single' | 'toggle',
  fieldName?: string
): Action {
  const blocked = field ? structuredFacetGuard(draft, scope, field, value, operator) : undefined;
  if (blocked) return blocked;
  const name = fieldName ?? (field && searchFieldName(field));
  if (!name || /\p{Cc}/u.test(value)) return { selected: false };
  const query = readFacetQuery(draft.query ?? '', name);
  const matches = (item: string) => (name === 'status' ? item.toUpperCase() === value.toUpperCase() : item === value);
  return applySelection(query, { name, value, matches }, operator, intent);
}

function applySelection(query: Query, selection: Selection, operator: '=' | '!=', intent: 'single' | 'toggle'): Action {
  if (!query.tokens) return { selected: false };
  if (operator === '=' && intent === 'toggle' && query.mentions && !query.clauses.length) return { selected: false };
  const result =
    operator === '=' && intent === 'single'
      ? replaceWithSingle(query, selection)
      : toggleValue(query, selection, operator);
  if (result.text.length > 8192) return { selected: false };
  return { selected: result.selected, update: { field: 'query', value: result.text } };
}

export function withoutSimpleFacetField(search: string, field: string) {
  const query = readFacetQuery(search, field);
  return editFacetClauses(query, new Map(query.clauses.map(clause => [clause, ''])));
}
