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

export type FacetToken = {
  start: number;
  end: number;
  kind: 'symbol' | 'word' | 'quoted' | 'pattern';
  value: string;
  depth: number;
};

// LogSearchParser uses Character.isWhitespace, which keeps nonbreaking spaces inside a word.
const space = /[ \t\r\n\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]/u;
const punctuation = '():[]<>';
const quotedValue = /"((?:\\[^\p{Cc}]|[^"\\\p{Cc}])*)"/uy;

function unescapeValue(raw: string) {
  return raw.replace(/\\(.)/gsu, '$1');
}

function readWord(text: string, start: number, depth: number): FacetToken | undefined {
  let end = start;
  let pattern = false;
  while (end < text.length) {
    const char = text[end]!;
    if (space.test(char) || punctuation.includes(char)) break;
    if (char === '"' || /\p{Cc}/u.test(char)) return undefined;
    if (char === '\\') {
      end++;
      if (end === text.length || /\p{Cc}/u.test(text[end]!)) return undefined;
    } else if (char === '*' || char === '?') pattern = true;
    end++;
  }
  return { start, end, depth, kind: pattern ? 'pattern' : 'word', value: unescapeValue(text.slice(start, end)) };
}

function nextToken(text: string, start: number, depth: number): FacetToken | undefined {
  const char = text[start]!;
  if (char === '"') {
    quotedValue.lastIndex = start;
    const match = quotedValue.exec(text);
    return match
      ? { start, end: quotedValue.lastIndex, depth, kind: 'quoted', value: unescapeValue(match[1]!) }
      : undefined;
  }
  const minus = char === '-' && !/[.\p{Nd}]/u.test(text[start + 1] ?? '');
  if (!minus && !punctuation.includes(char)) return readWord(text, start, depth);
  const end = start + ('<>'.includes(char) && text[start + 1] === '=' ? 2 : 1);
  return { start, end, depth, kind: 'symbol', value: text.slice(start, end) };
}

export function facetTokens(text: string): FacetToken[] | undefined {
  if (text.length > 8192) return undefined;
  const tokens: FacetToken[] = [];
  const endings: string[] = [];
  for (let start = 0; start < text.length;) {
    if (space.test(text[start]!)) {
      start++;
      continue;
    }
    const token = nextToken(text, start, endings.length);
    if (!token) return undefined;
    if (token.kind === 'symbol') {
      if (token.value === '(') endings.push(')');
      if (token.value === '[') endings.push(']');
      if ((token.value === ')' || token.value === ']') && endings.pop() !== token.value) return undefined;
    }
    tokens.push(token);
    start = token.end;
  }
  return endings.length ? undefined : tokens;
}

export function isOperator(token: FacetToken | undefined, value: string) {
  return token?.kind !== 'quoted' && token?.value === value;
}

export function requiresFacetGroup(tokens: FacetToken[] | undefined) {
  return (
    !tokens ||
    tokens.some((token, index) => {
      if (token.kind !== 'word') return false;
      // An escaped bracket can open or close an expression in the parser, depending on its operand.
      if (['(', ')', '[', ']', ':', '>', '<', '>=', '<='].includes(token.value)) return true;
      if (token.depth || isOperator(tokens[index - 1], ':')) return false;
      // Retain the existing conservative edit for standalone lowercase Boolean spellings.
      return ['OR', 'or', 'and'].includes(token.value);
    })
  );
}
