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
import 'reflect-metadata';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VariableNodeFields } from './variable-node-fields';
import { GroupLibraryFields } from './reusable-group-fields';
import type { PlanGroup } from './workflow-materials';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/shared-variables', () => ({
  useSharedVariableCatalog: () => ({ data: [], isPending: false, isError: false })
}));
afterEach(cleanup);

function VariablesHarness() {
  const [data, setData] = useState<Record<string, unknown>>({});
  return <VariableNodeFields data={data} update={patch => setData(current => ({ ...current, ...patch }))} />;
}

function GroupsHarness() {
  const [groups, setGroups] = useState<PlanGroup[]>([]);
  const [data, setData] = useState<Record<string, unknown>>({
    operations: [{ kind: 'wait', target: 'Account overview' }]
  });
  return (
    <GroupLibraryFields
      data={data}
      update={patch => setData(current => ({ ...current, ...patch }))}
      groups={groups}
      updateGroups={setGroups}
    />
  );
}

describe('inline node materials', () => {
  it('adds, edits and removes public variables inside the session node', () => {
    render(<VariablesHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'inspection.variables.add' }));
    fireEvent.change(screen.getByLabelText('inspection.variables.name'), { target: { value: 'heading' } });
    fireEvent.change(screen.getByLabelText('inspection.variables.text'), { target: { value: 'Account overview' } });
    expect(screen.getByLabelText('inspection.variables.name')).toHaveValue('heading');
    fireEvent.click(screen.getByRole('button', { name: 'inspection.variables.remove' }));
    expect(screen.queryByLabelText('inspection.variables.name')).not.toBeInTheDocument();
  });
  it('publishes local operations and edits the referenced group without clearing its operations', () => {
    render(<GroupsHarness />);
    fireEvent.change(screen.getByLabelText('inspection.groups.name'), { target: { value: 'Navigation' } });
    fireEvent.click(screen.getByRole('button', { name: 'inspection.groups.publish' }));
    expect(screen.getByText('inspection.groups.sharedHint')).toBeInTheDocument();
    expect(screen.getByLabelText('inspection.operationTarget')).toHaveValue('Account overview');
    fireEvent.change(screen.getByLabelText('inspection.operationTarget'), { target: { value: '{{vars.heading}}' } });
    expect(screen.getByLabelText('inspection.operationTarget')).toHaveValue('{{vars.heading}}');
  });
});
