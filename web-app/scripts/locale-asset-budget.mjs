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
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

/** Data assets must match the complete trusted catalogs; moving arbitrary code into JSON cannot satisfy this gate. */
export function checkLocaleAssets(sourceDirectory, assetDirectory) {
  const sources = readdirSync(sourceDirectory, { recursive: true }).filter(name => String(name).endsWith('.json'));
  const assets = new Set(readdirSync(assetDirectory).filter(name => /^locale-.*\.json$/.test(name)));
  const failures = [];
  let bytes = 0;
  let gzipBytes = 0;
  for (const relative of sources) {
    const prefix = `locale-${String(relative).replaceAll('\\', '-').replaceAll('/', '-').slice(0, -5)}-`;
    const matches = [...assets].filter(name => name.startsWith(prefix));
    if (matches.length !== 1) {
      failures.push(`locale ${relative} requires exactly one content-addressed data asset`);
      continue;
    }
    const name = matches[0];
    assets.delete(name);
    const content = readFileSync(join(assetDirectory, name));
    bytes += content.byteLength;
    gzipBytes += gzipSync(content).byteLength;
    const expected = JSON.stringify(JSON.parse(readFileSync(join(sourceDirectory, relative), 'utf8')));
    if (content.toString('utf8') !== expected) failures.push(`locale asset ${name} differs from its source catalog`);
  }
  for (const name of assets) failures.push(`unexpected locale data asset ${name}`);
  return { failures, bytes, gzipBytes, count: sources.length };
}
