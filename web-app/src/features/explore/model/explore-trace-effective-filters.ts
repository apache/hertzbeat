/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// Mirrors the legacy executor's predicate maps for receipt comparison; typed operation values never enter this parser.
export function traceEffectiveFilters(raw: string | null) {
  const include: Record<string, string[]> = {},
    exclude: Record<string, string[]> = {};
  for (const clause of splitLegacyFilter(raw ?? '', true)) appendPredicate(clause, include, exclude);
  return { include, exclude };
}
function appendPredicate(clause: string, include: Record<string, string[]>, exclude: Record<string, string[]>) {
  const list = clause.match(/^\s*([A-Za-z0-9._:-]+)\s+(NOT\s+IN|IN)\s+\((.+)\)\s*$/iu);
  const text = clause.match(/^\s*([A-Za-z0-9._:-]+)\s+(NOT\s+CONTAINS|CONTAINS)\s+(.+)\s*$/iu);
  const presence = clause.match(/^\s*([A-Za-z0-9._:-]+)\s+(NOT\s+EXISTS|EXISTS)\s*$/iu);
  const notEquals = clause.match(/^\s*([A-Za-z0-9._:-]+)\s*!=\s*(.+?)\s*$/u);
  if (list) {
    for (const value of splitLegacyFilter(list[3]!, false))
      add(list[2]!.toUpperCase().startsWith('NOT') ? exclude : include, list[1]!, unquote(value));
  } else if (text)
    add(
      include,
      text[1]!,
      (text[2]!.toUpperCase().startsWith('NOT') ? '__hz_not_contains__:' : '__hz_contains__:') + unquote(text[3]!)
    );
  else if (presence)
    add(include, presence[1]!, presence[2]!.toUpperCase().startsWith('NOT') ? '__hz_not_exists__' : '__hz_exists__');
  else if (notEquals) add(exclude, notEquals[1]!, unquote(notEquals[2]!));
  else {
    const equal = clause.indexOf('='),
      colon = clause.indexOf(':');
    const index = equal < 0 ? colon : colon < 0 ? equal : Math.min(equal, colon);
    if (index <= 0) throw new Error('Unsupported executed raw predicate');
    add(include, clause.slice(0, index).trim(), unquote(clause.slice(index + 1)));
  }
}
function add(map: Record<string, string[]>, key: string, value: string) {
  if (!value) return;
  const values = (map[key] ??= []);
  if (!values.includes(value)) values.push(value);
}
function unquote(raw: string) {
  const value = raw.trim();
  return value.length >= 2 && ['"', "'"].includes(value[0]!) && value.at(-1) === value[0]
    ? value.slice(1, -1).trim()
    : value;
}
type FilterScan = { quote: string; depth: number; index: number; separator: boolean };
function filterSeparator(raw: string, index: number, depth: number, clauses: boolean) {
  return depth === 0 && (raw[index] === ',' || (clauses && /^ and /iu.test(raw.slice(index))));
}
function scanFilter(raw: string, index: number, quote: string, depth: number, clauses: boolean): FilterScan {
  const c = raw[index]!;
  if (quote) return { quote: c === quote ? '' : quote, depth, index: c === '\\' ? index + 1 : index, separator: false };
  if (c === '"' || c === "'") return { quote: c, depth, index, separator: false };
  if (clauses && c === '(') return { quote, depth: depth + 1, index, separator: false };
  if (clauses && c === ')') return { quote, depth: Math.max(0, depth - 1), index, separator: false };
  const separator = filterSeparator(raw, index, depth, clauses);
  return { quote, depth, index: separator && c !== ',' ? index + 4 : index, separator };
}
export function splitLegacyFilter(raw: string, clauses: boolean) {
  const items: string[] = [];
  let start = 0,
    depth = 0,
    quote = '';
  for (let i = 0; i < raw.length; i++) {
    const state = scanFilter(raw, i, quote, depth, clauses);
    if (state.separator) {
      const value = raw.slice(start, i).trim();
      if (value) items.push(value);
      start = state.index + 1;
    }
    i = state.index;
    quote = state.quote;
    depth = state.depth;
  }
  const final = raw.slice(start).trim();
  if (final) items.push(final);
  return items;
}
