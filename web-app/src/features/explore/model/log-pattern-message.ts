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

type Token = { text: string; kind: 'fixed' | 'word' | 'value' };

// Keep lexical values verbatim. Delimiters, including a literal '?', are part of the message shape.
const valueTokens = [
  /(?<![\p{L}\p{N}_])(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/u,
  /(?<==)[^\s,;()[\]{}"']+/u,
  /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/u,
  /(?<![\w.])[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/u
];
const wordToken = /[\p{L}_][\p{L}\p{M}\d_]*/u;
const lexeme = new RegExp(
  '(?<value>' + valueTokens.map(re => re.source).join('|') + ')|(?<word>' + wordToken.source + ')',
  'giu'
);

export function logMessageTokens(message: string) {
  const tokens: Token[] = [];
  let end = 0;
  for (const match of message.matchAll(lexeme)) {
    if (match.index > end) tokens.push({ text: message.slice(end, match.index), kind: 'fixed' });
    tokens.push({ text: match[0], kind: match.groups?.value === undefined ? 'word' : 'value' });
    end = match.index + match[0].length;
  }
  if (end < message.length) tokens.push({ text: message.slice(end), kind: 'fixed' });
  return tokens;
}

// Messages share a candidate only if their first word, punctuation and token roles agree.
export function logMessageShape(tokens: Token[]) {
  const first = tokens.findIndex(token => token.kind === 'word');
  return tokens.map((token, i) => {
    if (token.kind === 'value') return null;
    if (token.kind === 'word' && i !== first) return false;
    return token.text;
  });
}

export function variableWords(messages: { tokens: Token[] }[]) {
  const first = messages[0]!.tokens;
  const words = first.flatMap((token, i) => (token.kind === 'word' ? [i] : []));
  const varying = words.filter(i => messages.some(message => message.tokens[i]!.text !== first[i]!.text));
  // Keep at least two fixed words for each learned word slot. Unrelated text stays in separate groups.
  return new Set(varying.length * 3 <= words.length ? varying : []);
}

export function messageParts(tokens: Token[], learned: Set<number>) {
  const parts = [''];
  const values: string[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.kind === 'value' || learned.has(index)) {
      values.push(token.text);
      parts.push('');
    } else {
      parts[parts.length - 1] += token.text;
    }
  }
  return { parts, values };
}
