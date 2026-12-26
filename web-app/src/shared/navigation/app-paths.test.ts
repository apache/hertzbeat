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

import {
  buildAlertIntegrationPath,
  buildAlertInvestigationRoutePath,
  buildEntityDetailPath,
  buildEntityEditPath,
  buildMonitorDetailPath,
  buildMonitorEditPath,
  buildMonitorCreatePath,
  buildMonitorListPath,
  applicationRoutePaths,
  entityRoutePaths,
  type MonitorListRouteContext
} from './app-paths';

describe('application path builders', () => {
  it('builds Monitor list and detail targets from their canonical templates', () => {
    expect(buildMonitorListPath()).toBe('/monitors');
    expect(buildMonitorListPath({ app: 'website', labels: 'env:prod' })).toBe(
      '/monitors?app=website&labels=env%3Aprod'
    );
    expect(buildMonitorDetailPath(7)).toBe('/monitors/7');
    expect(buildMonitorDetailPath('9007199254740993')).toBe('/monitors/9007199254740993');
    expect(buildMonitorDetailPath('7/extra')).toBe('/monitors/7%2Fextra');
    expect(buildMonitorEditPath(7)).toBe('/monitors/7/edit');
  });

  it('allows only public Monitor filters into the query target', () => {
    const context: MonitorListRouteContext & { token: string; credential: string } = {
      app: 'website',
      labels: 'env:prod',
      token: 'private-token',
      credential: 'private-credential'
    };

    const target = buildMonitorListPath(context);
    expect(target).toBe('/monitors?app=website&labels=env%3Aprod');
    expect(target).not.toContain('private-token');
    expect(target).not.toContain('private-credential');
  });

  it('builds the canonical external-alert integration path without query data', () => {
    expect(buildAlertIntegrationPath('prometheus')).toBe('/alerts/integrations/prometheus');
  });

  it('builds the durable single-alert investigation route from its canonical template', () => {
    expect(buildAlertInvestigationRoutePath(11)).toBe('/alerts/11/investigate');
    expect(() => buildAlertInvestigationRoutePath(0)).toThrow('Alert identity is invalid');
  });

  it('builds canonical resource create and edit paths centrally', () => {
    expect(entityRoutePaths.create).toBe('/entities/new');
    expect(entityRoutePaths.discovery).toBe('/entities/discovery');
    expect(entityRoutePaths.import).toBe('/entities/import');
    expect(entityRoutePaths.definition).toBe('/entities/:entityId/definition');
    expect(buildEntityDetailPath(7, '/topology?depth=2')).toBe('/entities/7?returnTo=%2Ftopology%3Fdepth%3D2');
    expect(buildEntityEditPath(7)).toBe('/entities/7/edit');
  });

  it('owns the topology page path centrally', () => {
    expect(applicationRoutePaths.topology).toBe('/topology');
  });

  it('owns both Dashboard start destinations and safely encodes the monitor return path', () => {
    expect(applicationRoutePaths.instrumentation).toBe('/observability/integration');
    expect(buildMonitorCreatePath({ returnTo: applicationRoutePaths.dashboard })).toBe(
      '/monitors/new?returnTo=%2Fdashboard'
    );
  });
});
