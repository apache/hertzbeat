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

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import type { Plugin } from 'vite';

const normalizePath = (path: string) => path.replaceAll('\\', '/');

/** Keep trusted, source-owned translations as hashed data assets loaded only with their locale. */
export function localeCatalogPlugin(directory: string): Plugin {
  directory = `${normalizePath(resolve(directory))}/`;
  return {
    name: 'locale-default-export',
    apply: 'build',
    enforce: 'post',
    transform(_code, id) {
      if (!id.endsWith('.json') || !normalizePath(resolve(id)).startsWith(directory)) return;
      const source = JSON.stringify(JSON.parse(readFileSync(id, 'utf8')));
      const integrity = `sha256-${createHash('sha256').update(source).digest('base64')}`;
      const name = `locale-${normalizePath(relative(directory, id)).replaceAll('/', '-')}`;
      const reference = this.emitFile({ type: 'asset', name, source });
      return {
        code: `let retry = false;
export default async function loadCatalog() {
  try {
    const response = await fetch(import.meta.ROLLUP_FILE_URL_${reference}, {
      integrity: '${integrity}',
      signal: AbortSignal.timeout(10_000),
      cache: retry ? 'reload' : 'default'
    });
    if (!response.ok) throw new Error('LOCALE_ASSET_UNAVAILABLE:' + response.status);
    const messages = await response.json();
    retry = false;
    return messages;
  } catch (error) {
    retry = true;
    throw error;
  }
}`,
        map: null
      };
    }
  };
}
