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

import { facetTokens, isOperator, requiresFacetGroup, type FacetToken } from './explore-log-facet-tokens';

export type SimpleFacet = { first: number; last: number; negative: boolean; values: string[] };
export type FacetEdits = Map<SimpleFacet, string>;
type FacetQuery = ReturnType<typeof readFacetQuery>;

function literal(token: FacetToken | undefined) {
  return token?.kind === 'quoted' || (token?.kind === 'word' && !['AND', 'OR', 'NOT', 'TO'].includes(token.value));
}

function simpleValues(tokens: FacetToken[], start: number) {
  if (literal(tokens[start])) return { last: start, values: [tokens[start]!.value] };
  if (!isOperator(tokens[start], '(')) return undefined;
  const values: string[] = [];
  for (let index = start + 1; literal(tokens[index]); index += 2) {
    values.push(tokens[index]!.value);
    if (isOperator(tokens[index + 1], ')')) return { last: index + 1, values };
    if (!isOperator(tokens[index + 1], 'OR')) break;
  }
  return undefined;
}

function unary(tokens: FacetToken[], index: number) {
  const token = tokens[index];
  return isOperator(token, 'NOT') || (isOperator(token, '-') && !isOperator(tokens[index - 1], ':'));
}

export function readFacetQuery(search: string, name: string) {
  const tokens = facetTokens(search);
  const grouped = requiresFacetGroup(tokens);
  const clauses: SimpleFacet[] = [];
  let mentions = false;
  const field = name.replaceAll('\\:', ':');
  tokens?.forEach((token, index) => {
    if (token.kind !== 'word' || token.value !== field || !isOperator(tokens[index + 1], ':')) return;
    mentions = true;
    if (grouped || token.depth) return;
    const negative = unary(tokens, index - 1);
    const first = negative ? index - 1 : index;
    if (unary(tokens, first - 1)) return;
    const values = simpleValues(tokens, index + 2);
    if (values) clauses.push({ first, negative, ...values });
  });
  return { search, tokens, clauses, mentions };
}

export function appendFacetClause(search: string, clause: string, tokens = facetTokens(search)) {
  const text = tokens ? search.slice(tokens[0]?.start ?? 0, tokens.at(-1)?.end ?? 0) : search;
  if (!text) return clause;
  return `${requiresFacetGroup(tokens) ? `(${text})` : text} AND ${clause}`;
}

type QueryPiece = { start: number; end: number; text: string; conjunction: boolean; replacement: boolean };

function applyEdit(pieces: QueryPiece[], clause: SimpleFacet, replacement: string) {
  let { first, last } = clause;
  if (replacement) {
    pieces.splice(first, last - first + 1, {
      start: pieces[first]!.start,
      end: pieces[last]!.end,
      text: replacement,
      conjunction: false,
      replacement: true
    });
    return;
  }
  if (pieces[first - 1]?.conjunction) first--;
  else if (pieces[last + 1]?.conjunction) last++;
  pieces.splice(first, last - first + 1);
}

function separator(search: string, left: QueryPiece, right: QueryPiece) {
  const gap = search.slice(left.end, right.start);
  // Deleted operands may bring a function name next to a parenthesis. Preserve the conjunction explicitly.
  if (gap.trim()) return left.conjunction || right.conjunction ? ' ' : ' AND ';
  if (!gap && (left.replacement || right.replacement)) return ' ';
  return gap;
}

function joinPieces(search: string, pieces: QueryPiece[]) {
  const first = pieces[0];
  if (!first) return '';
  const lead = search.slice(0, first.start);
  let result = (lead.trim() ? '' : lead) + first.text;
  for (let index = 1; index < pieces.length; index++) {
    const left = pieces[index - 1]!;
    const right = pieces[index]!;
    result += separator(search, left, right) + right.text;
  }
  const tail = search.slice(pieces.at(-1)!.end);
  return tail.trim() ? result : result + tail;
}

export function editFacetClauses({ search, tokens, clauses }: FacetQuery, edits: FacetEdits) {
  if (!tokens || !edits.size) return search;
  const pieces = tokens.map(token => ({
    start: token.start,
    end: token.end,
    text: search.slice(token.start, token.end),
    conjunction: !token.depth && isOperator(token, 'AND'),
    replacement: false
  }));
  // Editing right to left keeps token offsets valid and consumes each shared AND only once.
  for (const clause of [...clauses].reverse()) {
    const replacement = edits.get(clause);
    if (replacement !== undefined) applyEdit(pieces, clause, replacement);
  }
  return joinPieces(search, pieces);
}
