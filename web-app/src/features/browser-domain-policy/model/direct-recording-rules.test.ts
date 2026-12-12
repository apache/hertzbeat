/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { describe, expect, it } from 'vitest';
import { directRecordingOrigin } from './direct-recording-rules';
describe('direct recording review origin', () => {
  it('removes secret path, query and fragment, preserving exact port and scheme', () => {
    expect(directRecordingOrigin('https://Example.com/private?token=secret#fragment')).toBe('https://example.com:443');
    expect(directRecordingOrigin('http://example.com:8080/a')).toBe('http://example.com:8080');
  });
  it('rejects credentials and non-web targets', () => {
    for (const value of ['https://user:secret@example.com', 'file:///tmp/a', 'invalid'])
      expect(directRecordingOrigin(value)).toBeUndefined();
  });
});
