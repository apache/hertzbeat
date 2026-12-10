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
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthoringChanges } from './authoring-changes';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('shows structured operation changes as readable evidence', () => {
  render(
    <AuthoringChanges
      base={{ name: '', canvas: { nodes: [], edges: [] } }}
      proposal={{
        name: '',
        additions: [],
        changes: [{ nodeId: 'steps', field: 'operations', value: [{ kind: 'wait', target: 'ready' }] }]
      }}
    />
  );
  expect(screen.getByText(/"target": "ready"/)).toBeInTheDocument();
  expect(screen.queryByText('[object Object]')).not.toBeInTheDocument();
});

it('shows the selected public credential name before explicit apply', () => {
  render(
    <AuthoringChanges
      base={{ name: '', canvas: { nodes: [], edges: [] } }}
      proposal={{
        name: '',
        additions: [],
        changes: [],
        credentialSelections: [{ nodeTarget: 'signin', name: 'Operations', selectionAction: 'select' }]
      }}
    />
  );
  expect(screen.getByText('Operations')).toBeInTheDocument();
  expect(screen.getByText('inspection.authoring.fields.credentialSelection')).toBeInTheDocument();
});
