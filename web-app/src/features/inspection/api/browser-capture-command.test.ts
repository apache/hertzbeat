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
import { afterEach, expect, it, vi } from 'vitest';
import { browserWorkspaceCommand } from './browser-workspace-api';
const transport = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessagePostWithErrorEnvelope: transport
}));
afterEach(() => vi.clearAllMocks());
it('opts recording into the origin-aware protocol without granting any capture origin', async () => {
  await browserWorkspaceCommand('run', 'scope', 'client', 'record');
  expect(transport).toHaveBeenCalledWith(
    expect.any(String),
    {
      clientId: 'client',
      id: expect.any(String),
      action: 'record',
      originAware: true
    },
    expect.any(Object)
  );
});
it('sends only the explicit document-bound grant with the capture action', async () => {
  await browserWorkspaceCommand('run', 'scope', 'client', 'captureOrigin', undefined, undefined, undefined, {
    origin: 'https://example.net',
    documentId: 'doc-1'
  });
  expect(transport).toHaveBeenCalledWith(
    expect.any(String),
    {
      clientId: 'client',
      id: expect.any(String),
      action: 'captureOrigin',
      origin: 'https://example.net',
      documentId: 'doc-1'
    },
    expect.any(Object)
  );
});
