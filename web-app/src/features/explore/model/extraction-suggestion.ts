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

import { calculatedOutputName, type SampleRange } from './explore-log-calculated-field-expression';
import type { LogCalculatedV2 } from './explore-log-calculated-v2';

export type { SampleRange } from './explore-log-calculated-field-expression';
type Capture = SampleRange & { name: string };
type Token = SampleRange & { text: string; literal: boolean };

// Textareas normalize CRLF and CR. Inspector DOM Ranges already use offsets in the source string.
export function sampleSelection(sample: string, start: number, end: number): SampleRange {
  if (!sample.includes('\r')) return { start, end };
  const offset = (index: number) => {
    let raw = 0;
    for (let i = 0; i < index && raw < sample.length; i++, raw++) {
      if (sample.startsWith('\r\n', raw)) raw++;
    }
    return raw;
  };
  return { start: offset(start), end: offset(end) };
}

function labelledValues(sample: string): Capture[] {
  const keys = Array.from(sample.matchAll(/(?:^|[\s,;|])([A-Za-z][\w.-]*)=/gu));
  return keys
    .map((key, index) => {
      const start = key.index + key[0].length;
      const value = sample.slice(start, keys[index + 1]?.index).trimEnd();
      const number = /^([+-]?[0-9]+(?:\.[0-9]+)?)(?:ms|ns|us|µs|s|%)$/u.exec(value)?.[1];
      return { start, end: start + (number ?? value).length, name: key[1]! };
    })
    .filter(value => value.end > value.start);
}

function inferredValues(sample: string, labelled: Capture[]): Capture[] {
  if (labelled.length) return labelled;
  const access = /^([0-9a-fA-F:.]+)\s+([A-Z]+)\s+\/(?:\S*\/)?([^/\s]+)\s+([1-5][0-9]{2})$/du.exec(sample);
  if (!access?.indices) return [{ start: 0, end: sample.length, name: 'extracted_value' }];
  return access.indices
    .slice(1)
    .map(([start, end], i) => ({ start, end, name: ['ip', 'method', 'resource', 'status'][i]! }));
}

function splitsSurrogate(text: string, offset: number) {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function validRanges(sample: string, ranges: SampleRange[]) {
  return (
    ranges.length <= 8 &&
    ranges.every(
      ({ start, end }, i) =>
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= 0 &&
        end <= sample.length &&
        start < end &&
        (i === 0 || start >= ranges[i - 1]!.end) &&
        !splitsSurrogate(sample, start) &&
        !splitsSurrogate(sample, end) &&
        Boolean(sample.slice(start, end).trim())
    )
  );
}

function literal(text: string) {
  return text
    .replace(/[.*+?^{}$()|[\]\\]/gu, '\\$&')
    .replace(/\n/gu, '\\n')
    .replace(/\r/gu, '\\r')
    .replace(/\t/gu, '\\t');
}

function tokensOf(sample: string): Token[] {
  return Array.from(sample.matchAll(/[A-Za-z][\w.-]*=|\s+|[^\s=/:,;|.-]+|./gsu), m => ({
    start: m.index,
    end: m.index + m[0].length,
    text: m[0],
    literal: m[0].endsWith('=') || /^[\s/:,;|.-]+$/u.test(m[0])
  }));
}

function piece(token: Token, from: number, to: number, capture: boolean, word: string) {
  const text = token.text.slice(Math.max(from - token.start, 0), Math.min(to, token.end) - token.start);
  if (token.literal || (!capture && (from > token.start || to < token.end))) return literal(text);
  if (/^[+-]?[0-9]+$/u.test(text)) return '[+-]?[0-9]+';
  return word;
}

export function suggestExtraction(sample: string, selections: SampleRange[], fields?: LogCalculatedV2['fields']) {
  if (!sample.trim() || new TextEncoder().encode(sample).byteLength > 16_384) return undefined;
  const candidates = inferredValues(sample, labelledValues(sample));
  const ranges = selections.length
    ? selections.map(range => ({
        ...range,
        name: candidates.find(v => v.start <= range.start && v.end >= range.end)?.name ?? 'extracted_value'
      }))
    : candidates;
  ranges.sort((a, b) => a.start - b.start);
  if (!validRanges(sample, ranges)) return undefined;
  const tokens = tokensOf(sample);
  // Two captures in one undelimited token have no stable boundary on the next log.
  if (tokens.some(t => !t.literal && ranges.filter(r => r.start < t.end && r.end > t.start).length > 1))
    return undefined;
  const delimiters = [...new Set(sample.match(/[=/:,;|.-]/gu))].join('').replaceAll('-', '\\-');
  const word = '[^\\s' + delimiters + ']+';
  const part = (from: number, to: number, capture: boolean) =>
    tokens
      .filter(t => t.start < to && t.end > from)
      .map(t => piece(t, from, to, capture, word))
      .join('');
  const names: string[] = [];
  let pattern = '^';
  let previous = 0;
  for (const range of ranges) {
    const name = calculatedOutputName(range.name, fields, names);
    names.push(name);
    pattern += part(previous, range.start, false) + '(?<' + name + '>' + part(range.start, range.end, true) + ')';
    previous = range.end;
  }
  pattern += part(previous, sample.length, false) + '$';
  return new TextEncoder().encode(pattern).byteLength <= 256 ? { pattern, names } : undefined;
}
