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

type Labels = Map<string, string>;

function dimensions(name: string): Labels {
  if (!name.trimStart().startsWith('{')) return new Map();
  try {
    const record: unknown = JSON.parse(name);
    if (typeof record !== 'object' || record === null || Array.isArray(record)) return new Map();
    const entries = Object.entries(record);
    if (entries.every((entry): entry is [string, string] => typeof entry[1] === 'string')) return new Map(entries);
  } catch {
    // Some storage engines return a plain series name rather than a label set.
  }
  return new Map();
}

const preferred = ['mounted', 'mountpoint', 'interface_name', 'device', 'instance'];
function describe(labels: Labels, keys: string[]) {
  return keys
    .filter(key => labels.has(key))
    .map(key => key + '=' + labels.get(key)!)
    .join(', ');
}

// Preserve the wire key for selection and export. Only shorten the chart caption.
export function monitorHistoryLegends(series: readonly { name: string }[]) {
  const rows = series.map(({ name }) => ({ name, labels: dimensions(name) }));
  const labeled = rows.filter(row => row.labels.size);
  if (!labeled.length) return series.map(row => row.name);
  const keys = [...new Set(labeled.flatMap(row => [...row.labels.keys()]))].sort();
  const varying = keys.filter(key => labeled.some(row => row.labels.get(key) !== labeled[0]!.labels.get(key)));
  const candidates = varying.length ? varying : keys;
  const external = candidates.filter(key => !key.startsWith('hertzbeat_'));
  const visible = external.length ? external : candidates;
  const primary =
    preferred.find(key => (key === 'mounted' || key === 'mountpoint' ? keys.includes(key) : visible.includes(key))) ??
    (visible.length === 1 ? visible[0] : undefined);
  const titles = rows.map(({ name, labels }) => (primary && labels.get(primary)) || describe(labels, visible) || name);
  const counts = new Map<string, number>();
  for (const label of titles) counts.set(label, (counts.get(label) ?? 0) + 1);

  const used = new Set(rows.filter(row => !row.labels.size).map(row => row.name));
  return rows.map(({ name, labels }, i) => {
    if (!labels.size) return name;
    const title = titles[i]!;
    const extra =
      counts.get(title) === 1
        ? ''
        : describe(
            labels,
            varying.filter(key => key !== primary)
          );
    const base = extra ? title + ' · ' + extra : title;
    let label = base;
    for (let n = 2; used.has(label); n++) label = base + ' #' + n;
    used.add(label);
    return label;
  });
}
