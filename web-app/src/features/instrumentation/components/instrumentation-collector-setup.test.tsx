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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { selectLaunch } from '../model/instrumentation-launch';
import { collectorChecks, guideSetup, setupReady, type SetupDraft } from '../model/instrumentation-setup';
import { SetupInput } from './instrumentation-setup-input';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

function CollectorField({ field }: { field: 'metricsUrl' | 'logPath' }) {
  const id = field === 'metricsUrl' ? 'hertzbeat_prometheus' : 'hertzbeat_file_logs';
  const [parameters, set] = useState<SetupDraft>({ identity: 'edge', managerHost: 'localhost' });
  return (
    <>
      <SetupInput
        recipeId={id}
        environment="vm"
        field={field}
        parameters={parameters}
        service={{ name: 'orders', namespace: '', environment: '' }}
        onParameters={set}
      />
      <button onClick={() => set(selectLaunch(parameters, 'merge'))}>merge</button>
      <button onClick={() => set(selectLaunch(parameters, 'fresh'))}>fresh</button>
      <button disabled={!setupReady(id, parameters)}>next</button>
      <output data-launch={guideSetup(id, parameters).launch?.mode}>
        {guideSetup(id, parameters).hybrid?.[field]}
      </output>
    </>
  );
}
const use = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const input = () => screen.getByRole('textbox');

describe('collector samples', () => {
  it('requires an explicit sample selection even for an existing exporter at the same address', () => {
    render(<CollectorField field="metricsUrl" />);
    const url = 'http://127.0.0.1:19512/metrics';
    fireEvent.change(input(), { target: { value: url } });
    expect(screen.getByRole('status')).not.toHaveAttribute('data-launch');
    use('instrumentation.setup.localTarget');
    expect(screen.getByRole('status')).toHaveAttribute('data-launch', 'sample');
    use('merge');
    expect(screen.getByRole('status')).toHaveTextContent(url);
    expect(screen.getByRole('status')).toHaveAttribute('data-launch', 'merge');
    use('fresh');
    fireEvent.change(input(), { target: { value: url + '2' } });
    fireEvent.change(input(), { target: { value: url } });
    expect(screen.getByRole('status')).not.toHaveAttribute('data-launch');
  });

  it('restores the operator’s target without carrying a temporary Python probe into a running collector', () => {
    render(<CollectorField field="metricsUrl" />);
    const demo = 'instrumentation.setup.localTarget';
    const own = 'http://shop:3000/metrics';
    const other = 'http://api:8080/metrics';
    const example = 'http://127.0.0.1:19512/metrics';
    fireEvent.change(input(), { target: { value: own } });
    use(demo);
    use(demo);
    expect(input()).toHaveValue(example);
    expect(screen.getByRole('status')).toHaveTextContent(example);
    use('merge');
    expect(screen.queryByRole('button', { name: demo })).toBeNull();
    expect(input()).toHaveValue(own);
    expect(screen.getByRole('status')).toHaveTextContent(own);
    use('fresh');
    expect(input()).toHaveValue(example);
    fireEvent.change(input(), { target: { value: other } });
    use('merge');
    expect(input()).toHaveValue(other);
    use('fresh');
    expect(input()).toHaveValue(other);
  });
  it.each([
    ['metricsUrl', 'localTarget'],
    ['logPath', 'tryDirectory']
  ] as const)('requires a real %s in merge mode and retains explicit input', (field, action) => {
    render(<CollectorField field={field} />);
    use('instrumentation.setup.' + action);
    use('merge');
    expect(input()).toHaveValue('');
    expect(screen.getByRole('button', { name: 'next' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'instrumentation.setup.' + action })).toBeNull();
    const custom = field === 'metricsUrl' ? 'http://localhost:19512/metrics' : '/var/log/store/*.log';
    fireEvent.change(input(), { target: { value: custom } });
    expect(screen.getByRole('button', { name: 'next' })).toBeEnabled();
    expect(screen.queryByText('instrumentation.setup.patternLog')).toBeNull();
    expect(screen.queryByText(/hertzbeat-sample\.log/)).toBeNull();
    use('fresh');
    expect(input()).toHaveValue(custom);
  });
  it('distinguishes mandatory checks on a new package from an already running collector', () => {
    const checks = collectorChecks('nginx', { requestUrl: 'http://localhost/orders' });
    expect(checks).toContain('runtime/linux-arm64/hertzbeat-otel-runtime');
    expect(checks).toContain('runtime/linux-amd64/hertzbeat-otel-runtime');
    expect(checks).toContain('1159 4317 4318 8888 13133');
    expect(checks).toContain('COMMON_SECRET');
    expect(checks).toContain('CLUSTER_AUTH_ACTIVE_SECRET');
    expect(checks).toContain("test -r '/var/log/nginx/access.log'");
    expect(checks).toContain('command -v curl');
    const merge = collectorChecks('nginx', { launch: 'merge' });
    expect(merge).not.toContain('netstat -tln');
    expect(merge).not.toContain('COMMON_SECRET');
    expect(merge).not.toContain('command -v curl');
    expect(merge).toContain("test -r '/var/log/nginx/access.log'");
    expect(checks).not.toMatch(/sudo|chmod|chown|mkdir|touch/);
  });
});
