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

import { parser } from '@lezer/json';

type JsonNode = ReturnType<typeof parser.parse>['topNode'];

function member(text: string, node: JsonNode | null, key: string): JsonNode | null {
  if (node?.name !== 'Object') return null;
  // JSON.parse takes the last member when a name is repeated.
  for (let property = node.lastChild; property; property = property.prevSibling) {
    const name = property.firstChild;
    if (property.name === 'Property' && name && JSON.parse(text.slice(name.from, name.to)) === key)
      return property.lastChild;
  }
  return null;
}

function atPath(text: string, node: JsonNode | null, path: readonly string[]) {
  for (const key of path) node = member(text, node, key);
  return node;
}

function source(text: string, node: JsonNode | null) {
  return node ? text.slice(node.from, node.to) : undefined;
}

/** Extract one value from already validated JSON without decoding its numeric tokens. */
export function jsonSourceAtPath(text: string, path: readonly string[]) {
  return source(text, atPath(text, parser.parse(text).topNode.firstChild, path));
}

/** Preserve the array order, including a slot for each item missing the requested member. */
export function jsonArrayItemSources(text: string, arrayPath: readonly string[], itemPath: readonly string[] = []) {
  const array = atPath(text, parser.parse(text).topNode.firstChild, arrayPath);
  const items: (string | undefined)[] = [];
  if (array?.name !== 'Array') return items;
  for (let item = array.firstChild; item; item = item.nextSibling) {
    if (!['[', ',', ']'].includes(item.name)) items.push(source(text, atPath(text, item, itemPath)));
  }
  return items;
}

/** Source ranges for numeric and composite values displayed in an expanded JSON tree. */
export function indexJsonSources(text: string) {
  const ranges = new Map<string, JsonNode>();
  function visit(node: JsonNode, path: string[]) {
    if (node.name !== 'Object' && node.name !== 'Array' && node.name !== 'Number') return;
    ranges.set(JSON.stringify(path), node);
    if (node.name === 'Object') {
      for (const property of node.getChildren('Property')) {
        const key = property.firstChild;
        if (key && property.lastChild)
          visit(property.lastChild, [...path, JSON.parse(text.slice(key.from, key.to)) as string]);
      }
    } else if (node.name === 'Array') {
      let index = 0;
      for (let item = node.firstChild; item; item = item.nextSibling) {
        if (!['[', ',', ']'].includes(item.name)) visit(item, [...path, String(index++)]);
      }
    }
  }
  const root = parser.parse(text).topNode.firstChild;
  if (root) visit(root, []);
  return (pathKey: string) => source(text, ranges.get(pathKey) ?? null);
}

export function prettyJsonSource(source: string) {
  const { rawJSON } = JSON as JSON & { rawJSON?: (token: string) => unknown };
  if (!rawJSON) return source;
  let exact = true;
  const record: unknown = JSON.parse(source, (_key, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number') return value;
    if (context?.source) return rawJSON(context.source);
    exact = false;
    return value;
  });
  return exact ? JSON.stringify(record, null, 2) : source;
}
