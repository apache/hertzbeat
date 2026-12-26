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

import { expect, type Page, type Route } from '@playwright/test';

type Request = {
  schemaVersion: number;
  startedAt?: number;
  service: { name: string; namespace?: string; environment?: string; serviceInstanceId?: string; endpoint?: string };
  intakeProfileId: string;
};

const send = (route: Route, data: unknown) => route.fulfill({ json: { code: 0, data } });

function detection(request: Request) {
  const { schemaVersion, startedAt = 1_800_000_000_000, ...selection } = request;
  const service = selection.service;
  const received = Boolean(request.startedAt);
  const detectedAt = received ? startedAt + 1500 : startedAt;
  const deadlineAt = startedAt + 120_000;
  const context = {
    serviceName: service.name,
    serviceNamespace: service.namespace || undefined,
    environment: service.environment || undefined,
    intakeProfileId: selection.intakeProfileId,
    serviceInstanceId: service.serviceInstanceId || undefined,
    endpoint: service.endpoint || undefined,
    startedAt,
    detectedAt
  };
  const signals = ['metrics', 'logs', 'traces'];
  return {
    schemaVersion,
    detectedAt,
    context: { ...selection, startedAt, windowEndAt: deadlineAt },
    signals: Object.fromEntries(
      signals.map(signal => [
        signal,
        received
          ? { status: 'received', lastReceivedAt: detectedAt }
          : { status: 'waiting', errorCode: 'signal_not_received' }
      ])
    ),
    polling: received
      ? { decision: 'complete', deadlineAt }
      : { decision: 'continue_polling', pollAfterMs: 1000, deadlineAt },
    queryJumpContext: context,
    queryJumps: signals.map(signal => ({ signal, enabled: received, context }))
  };
}

export async function receiptScenario(page: Page, mode: 'register' | 'review') {
  const calls: string[] = [];
  const service = { serviceName: 'checkout-one', environment: 'staging' };
  const window = { start: 1_800_000_000_000, end: 1_800_000_001_500 };
  await page.route('**/api/instrumentation/detect', route =>
    send(route, detection(route.request().postDataJSON() as Request))
  );
  await page.route('**/api/entities/services/observations/directory?*', route => {
    const params = Object.fromEntries(new URL(route.request().url()).searchParams);
    expect(params).toMatchObject({ ...service, start: String(window.start), end: String(window.end) });
    const registered = calls.includes('apply');
    return send(route, {
      state: 'ready',
      candidateLimit: null,
      totalElements: 1,
      pageIndex: 0,
      pageSize: 10,
      sort: 'errorCount',
      order: 'desc',
      window,
      population: 'observed_server_spans',
      source: 'greptime_native_otlp',
      resolutionSeconds: 0,
      content: [
        {
          identity: {
            workspaceId: 'default',
            entityType: 'service',
            entityId: registered ? '34' : null,
            serviceName: service.serviceName,
            serviceNamespace: null,
            deploymentEnvironment: service.environment
          },
          entity: registered
            ? {
                entity: { id: 34, type: 'service', name: service.serviceName, displayName: 'Checkout' },
                identityCount: 1,
                monitorCount: 0,
                relationCount: 0,
                activeAlertCount: 0
              }
            : null,
          registrationDetached: mode === 'review',
          summary: null,
          state: 'empty',
          signals: ['metrics', 'logs', 'traces']
        }
      ]
    });
  });
  await page.route('**/api/entities/services/observations/register/preview', route => {
    expect(route.request().postDataJSON()).toMatchObject({ ...service, ...window });
    calls.push('preview');
    return send(route, [{ service, status: 'new', monitors: [], monitorConflicts: 0 }]);
  });
  await page.route('**/api/entities/services/observations/register/apply', route => {
    expect(route.request().postDataJSON()).toEqual({ ...window, selections: [{ service, monitorIds: [] }] });
    calls.push('apply');
    return send(route, [{ service, status: 'created', entityId: 34 }]);
  });
  return calls;
}
