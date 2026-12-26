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

import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';
import type { FindingSnapshot, PersonalLogFinding } from '../model/log-finding';
import { logFindingSnapshotSchema } from './log-finding-schema';

type Selection = Pick<PersonalLogFinding, 'key' | 'revision'>;
const source = z
  .object({
    key: z.string().uuid(),
    revision: z.number().int().nonnegative().safe(),
    snapshot: z.string()
  })
  .strict();

export async function loadFindingSources(entries: Selection[]): Promise<FindingSnapshot[]> {
  return Promise.all(
    entries.map(async ({ key, revision }) => {
      const params = new URLSearchParams({ key, revision: String(revision) });
      const result = source.parse(await apiMessageGet('/api/log-findings?' + params.toString()));
      if (result.key !== key || result.revision !== revision) throw new Error('Finding source mismatch');
      const { title, snapshot } = logFindingSnapshotSchema.parse(result.snapshot);
      return { title, snapshot };
    })
  );
}
