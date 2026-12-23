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

import { describe, expect, it } from 'vitest';
import { arrayProcessor, arrayMap } from './array-processor-schema';

describe('stored array policies', () => {
  it('loads root extraction and preserves the distinction between append and map defaults', () => {
    expect(
      arrayProcessor.parse({
        type: 'array',
        operation: 'key-value',
        source: 'headers',
        keyToExtract: 'name',
        valueToExtract: 'v',
        target: null
      })
    ).toEqual({
      type: 'array',
      operation: 'key-value',
      source: 'headers',
      keyToExtract: 'name',
      valueToExtract: 'v',
      target: undefined,
      overrideTarget: false
    });
    expect(arrayProcessor.parse({ type: 'array', operation: 'append', source: 'ip', target: 'ips' })).toMatchObject({
      preserveSource: false
    });
    const map = {
      type: 'array_map',
      source: 'receipts',
      target: 'ids',
      processors: [
        {
          type: 'remapper',
          source: '$sourceElem.id',
          target: '$targetElem',
          fallbackSources: ['$sourceElem.legacy', 'base.id']
        }
      ]
    };
    const saved = arrayMap.parse(map);
    expect(saved.preserveSource).toBe(true);
    expect(saved.processors).toEqual([
      { ...map.processors[0], format: 'auto', preserveSource: false, overrideTarget: false }
    ]);
    expect(arrayMap.parse({ ...map, preserveSource: false }).preserveSource).toBe(false);
  });
  it('rejects an unsupported operation or nested processor in a saved policy', () => {
    expect(arrayProcessor.safeParse({ type: 'array', operation: 'unknown', source: 'items' }).success).toBe(false);
    expect(
      arrayMap.safeParse({ type: 'array_map', source: 'items', target: 'out', processors: [{ type: 'array_map' }] })
        .success
    ).toBe(false);
  });
});
