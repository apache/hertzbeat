// Licensed to the Apache Software Foundation (ASF) under one or more
// contributor license agreements. See the NOTICE file distributed with
// this work for additional information regarding copyright ownership.
// The ASF licenses this file to You under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with
// the License. You may obtain a copy of the License at
//
//     https://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function shardLocales(shard) {
  const match = /^(\d+)\/(\d+)$/.exec(shard);
  const index = match && Number(match[1]);
  const total = match && Number(match[2]);
  if (!match || total < 1 || index >= total) {
    throw new Error(`DOCS_BUILD_SHARD must be <index>/<total>, got '${shard}'`);
  }
  const { baseUrl, i18n } = require('../docusaurus.config.js');
  for (const locale of i18n.locales.filter((locale) => locale !== i18n.defaultLocale)) {
    const expected = `${baseUrl}${locale}/`;
    if (i18n.localeConfigs?.[locale]?.baseUrl !== expected) {
      throw new Error(`i18n.localeConfigs['${locale}'].baseUrl must be '${expected}' so that a single-locale build keeps the deployed URLs`);
    }
  }
  const ordered = [i18n.defaultLocale, ...i18n.locales.filter((locale) => locale !== i18n.defaultLocale)];
  const assigned = ordered.filter((_, position) => position % total === index);
  if (assigned.length === 0) {
    throw new Error(`Shard ${shard} has no locale to build: use at most ${ordered.length} shards`);
  }
  return assigned;
}

const shard = process.env.DOCS_BUILD_SHARD;
const args = shard ? ['build', '--locale', ...shardLocales(shard)] : ['build'];
const result = spawnSync(process.execPath, [require.resolve('@docusaurus/core/bin/docusaurus.mjs'), ...args], { stdio: 'inherit' });
if (result.error) {
  throw result.error;
}
process.exit(result.status ?? 1);
