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

import { expect, it } from 'vitest';
import { logFacetAction } from './explore-log-facet-action';
import type { LogFacetField } from './explore-log-facets';
import { withoutSimpleFacetField } from './explore-log-structured-facet-action';
import { draftFromQuery, type LogExploreSubmissionDraft } from './explore-submission-model';
import type { LogExploreQuery } from './explore-query';

const scope: LogExploreQuery = { signal: 'logs', timeRange: 'last-30m', query: '' };
const draft = { ...(draftFromQuery(scope) as LogExploreSubmissionDraft), searchSyntax: 'structured-v1' as const };
const status: LogFacetField = { id: 'builtin:severityCategory', source: 'builtin', key: 'severityCategory' };
const tag: LogFacetField = { id: 'attribute:tag', source: 'attribute', key: 'tag' };

function action(
  query: string,
  field: LogFacetField,
  value: string,
  operator: '=' | '!=' = '=',
  intent: 'toggle' | 'single' = 'toggle'
) {
  return logFacetAction({ ...draft, query }, scope, field, value, operator, intent);
}

it.each([
  ['"retry"NOT status:ERROR', '"retry"'],
  ['@n:[1 TO 2]NOT status:ERROR', '@n:[1 TO 2]'],
  ['NOT status:ERROR AND(service:a)', '(service:a)'],
  ['(service:a)AND NOT status:ERROR', '(service:a)'],
  ['NOT status:ERROR AND\tservice:a', 'service:a']
])('takes the complete unary operand and connector from %s', (query, remaining) => {
  expect(withoutSimpleFacetField(query, 'status')).toBe(remaining);
  expect(action(query, status, 'ERROR')).toEqual({ selected: false, update: { field: 'query', value: remaining } });
});

it('replaces a compact excluded field with a positive value', () => {
  expect(action('"retry"NOT status:ERROR', status, 'INFO', '=', 'single').update?.value).toBe('"retry" status:"INFO"');
});

it.each(['"x"NOT NOT status:ERROR', '@n:[1 TO 2]OR status:ERROR', 'NOT(status:ERROR)', '@tag[]:("A" OR "B")'])(
  'retains the ownership of a compound or nested expression in %s',
  query => {
    expect(withoutSimpleFacetField(query, 'status')).toBe(query);
    expect(withoutSimpleFacetField(query, '@tag')).toBe(query);
  }
);

it('preserves a compact disjunction when a single facet is appended', () => {
  const query = '@n:[1 TO 2]OR status:ERROR';
  expect(action(query, status, 'INFO', '=', 'single').update?.value).toBe(
    '(@n:[1 TO 2]OR status:ERROR) AND status:"INFO"'
  );
});

it.each(['"a or b"', '"INFO and WARN"', String.raw`"retry \"AND\" again"`, '"status:ERROR"'])(
  'keeps literal %s independent of the Status checkbox',
  phrase => {
    const unrestricted = phrase;
    const restricted = phrase + ' AND NOT status:ERROR';
    expect(action(unrestricted, status, 'ERROR')).toEqual({
      selected: true,
      update: { field: 'query', value: phrase + ' AND -status:"ERROR"' }
    });
    expect(withoutSimpleFacetField(restricted, 'status')).toBe(phrase);
    expect(action(restricted, status, 'ERROR').update?.value).toBe(phrase);
  }
);

it.each([
  [String.raw`NOT @tag:"x\:y"`, 'x:y'],
  [String.raw`NOT @tag:"a\tb"`, 'atb'],
  [String.raw`NOT @tag:"x\ y"`, 'x y'],
  [String.raw`NOT @tag:"back\\slash"`, 'back\\slash'],
  [String.raw`NOT @tag:x\*y`, 'x*y']
])('decodes the structured search literal in %s', (query, value) => {
  expect(withoutSimpleFacetField(query, '@tag')).toBe('');
  expect(action(query, tag, value)).toEqual({ selected: false, update: { field: 'query', value: '' } });
});

it('respects whitespace between the field, colon and value', () => {
  for (const query of ['NOT status: ERROR', 'NOT status\t:\tERROR']) {
    expect(action(query, status, 'ERROR').update?.value).toBe('');
    expect(withoutSimpleFacetField(query, 'status')).toBe('');
  }
});

it('keeps every explicit clause consistent with the Include checkbox', () => {
  function updated(result: ReturnType<typeof action>) {
    if (result.update?.field !== 'query') throw new Error('Expected a visible query update');
    return result.update.value;
  }
  const info = updated(action('', status, 'INFO', '=', 'single'));
  const exclude = updated(action(info, status, 'ERROR', '!='));
  const include = action(exclude, status, 'ERROR');
  expect(include).toEqual({ selected: false, update: { field: 'query', value: 'status:("INFO" OR "ERROR")' } });
  expect(action(updated(include), status, 'ERROR')).toEqual({
    selected: true,
    update: { field: 'query', value: 'status:"INFO"' }
  });
});

it('replaces all simple positives for Only and removes just the requested value from repeated exclusions', () => {
  expect(action('status:ERROR AND status:ERROR', status, 'INFO', '=', 'single').update?.value).toBe('status:"INFO"');
  expect(action('NOT status:ERROR AND -status:INFO AND -status:ERROR', status, 'ERROR').update?.value).toBe(
    '-status:INFO'
  );
  expect(action('service:a AND NOT status:(INFO OR ERROR) AND -status:ERROR', status, 'ERROR').update?.value).toBe(
    'service:a AND -status:"INFO"'
  );
});

it('keeps an escaped minus value and a lowercase attribute value attached to their fields', () => {
  for (const literal of [String.raw`@tag:\-`, '@tag:or']) {
    expect(withoutSimpleFacetField(literal + ' status:ERROR', 'status')).toBe(literal);
    expect(action(literal + ' status:ERROR', status, 'ERROR').selected).toBe(true);
  }
});

it('preserves an escaped final space in a saved operand when appending a facet', () => {
  const query = '@tag:x\\ ';
  expect(action(query, status, 'ERROR').update?.value).toBe(query + ' AND -status:"ERROR"');
});

it('keeps escaped grouping punctuation opaque', () => {
  const grouped = String.raw`\( status:ERROR OR status:INFO \)`;
  expect(withoutSimpleFacetField(grouped, 'status')).toBe(grouped);
  const single = String.raw`\( status:ERROR \)`;
  expect(withoutSimpleFacetField(single, 'status')).toBe(single);
});

it('preserves an implicit conjunction between separate operands after deleting the facet between them', () => {
  const query = 'CIDR status:ERROR (@ring:east OR @ring:west)';
  const remaining = 'CIDR AND (@ring:east OR @ring:west)';
  expect(withoutSimpleFacetField(query, 'status')).toBe(remaining);
  expect(action(query, status, 'ERROR').update?.value).toBe(remaining);
});
