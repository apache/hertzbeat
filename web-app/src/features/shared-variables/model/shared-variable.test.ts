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
import { expect, it } from 'vitest';
import { literalJson } from './shared-variable';
it('keeps public values typed and rejects implicit coercions', () => {
  expect(literalJson('TEXT', '42')).toBe('"42"');
  expect(literalJson('NUMBER', '42')).toBe('42');
  expect(literalJson('BOOLEAN', 'false')).toBe('false');
  expect(() => literalJson('NUMBER', '')).toThrow('INVALID_SHARED_VARIABLE');
  expect(() => literalJson('NUMBER', 'Infinity')).toThrow('INVALID_SHARED_VARIABLE');
  expect(() => literalJson('BOOLEAN', 'yes')).toThrow('INVALID_SHARED_VARIABLE');
});
