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

import { AlertContractError } from '../model/alert-model';
import { parseAlertGroupPage, parseAlertSummary } from './alert-schema';

const group = {
  id: 7,
  status: 'firing' as const,
  groupLabels: { alertname: 'HighLatency' },
  commonLabels: { severity: 'critical', 'service.name': 'checkout' },
  commonAnnotations: null,
  alertFingerprints: ['fingerprint-1'],
  alerts: [
    {
      id: 11,
      labels: { alertname: 'HighLatency', instance: 'checkout-1' },
      annotations: { summary: 'Checkout latency exceeded the threshold.' },
      content: 'Checkout latency is above 500 ms.',
      status: 'firing',
      triggerTimes: 3,
      startAt: 1784250000000,
      activeAt: 1784250060000,
      endAt: null,
      creator: 'ignored'
    }
  ],
  gmtUpdate: '2026-07-17 10:20:30',
  creator: 'ignored'
};

const firstPageQuery = {
  search: '',
  status: '',
  severity: '',
  serviceName: '',
  serviceNamespace: '',
  environment: '',
  pageIndex: 0,
  pageSize: 8
} as const;

function pageResponse<T>(
  content: T[],
  options: { totalElements?: number; pageIndex?: number; pageSize?: number } = {}
) {
  return {
    content,
    totalElements: options.totalElements ?? content.length,
    pageIndex: options.pageIndex ?? 0,
    pageSize: options.pageSize ?? 8
  };
}

describe('alert center wire schemas', () => {
  it('adapts the backend PageResponse envelope at the API boundary', () => {
    expect(parseAlertGroupPage(pageResponse([group]), firstPageQuery)).toMatchObject({
      totalElements: 1,
      totalPages: 1,
      number: 0,
      size: 8
    });
  });

  it('allowlists summary evidence and preserves the backend zero-total rate', () => {
    expect(
      parseAlertSummary({
        total: 10,
        dealNum: 4,
        rate: 40,
        priorityWarningNum: 2,
        priorityCriticalNum: 2,
        priorityEmergencyNum: 1,
        ignored: true
      })
    ).toEqual({
      total: 10,
      dealNum: 4,
      rate: 40,
      priorityWarningNum: 2,
      priorityCriticalNum: 2,
      priorityEmergencyNum: 1
    });
    expect(
      parseAlertSummary({
        total: 0,
        dealNum: 0,
        rate: 100,
        priorityWarningNum: 0,
        priorityCriticalNum: 0,
        priorityEmergencyNum: 0
      })
    ).toMatchObject({ total: 0, dealNum: 0, rate: 100 });
    expect(
      parseAlertSummary({
        total: 3,
        dealNum: 2,
        rate: 66.67,
        priorityWarningNum: 1,
        priorityCriticalNum: 0,
        priorityEmergencyNum: 0
      })
    ).toMatchObject({ total: 3, dealNum: 2, rate: 66.67 });
  });

  it.each([
    ['null summary', null],
    [
      'unsafe total',
      {
        total: Number.MAX_SAFE_INTEGER + 1,
        dealNum: 0,
        rate: 0,
        priorityWarningNum: 0,
        priorityCriticalNum: 0,
        priorityEmergencyNum: 0
      }
    ],
    [
      'processed count above total',
      { total: 3, dealNum: 4, rate: 100, priorityWarningNum: 0, priorityCriticalNum: 0, priorityEmergencyNum: 0 }
    ],
    [
      'active severities above remaining',
      { total: 3, dealNum: 2, rate: 66.67, priorityWarningNum: 1, priorityCriticalNum: 1, priorityEmergencyNum: 0 }
    ],
    [
      'inconsistent rate',
      { total: 3, dealNum: 2, rate: 65, priorityWarningNum: 1, priorityCriticalNum: 0, priorityEmergencyNum: 0 }
    ],
    [
      'over-precise rate drift',
      { total: 10, dealNum: 4, rate: 40.01, priorityWarningNum: 2, priorityCriticalNum: 2, priorityEmergencyNum: 1 }
    ]
  ])('rejects %s instead of presenting false summary evidence', (_label, value) => {
    expect(() => parseAlertSummary(value)).toThrow(AlertContractError);
  });

  it('allowlists a GroupAlert row and preserves server-local time verbatim', () => {
    expect(
      parseAlertGroupPage(
        {
          ...pageResponse([group]),
          pageable: { ignored: true }
        },
        firstPageQuery
      )
    ).toEqual({
      content: [
        {
          id: 7,
          status: 'firing',
          groupLabels: { alertname: 'HighLatency' },
          commonLabels: { severity: 'critical', 'service.name': 'checkout' },
          commonAnnotations: null,
          alertFingerprints: ['fingerprint-1'],
          alerts: [
            {
              id: 11,
              labels: { alertname: 'HighLatency', instance: 'checkout-1' },
              annotations: { summary: 'Checkout latency exceeded the threshold.' },
              content: 'Checkout latency is above 500 ms.',
              status: 'firing',
              triggerTimes: 3,
              startAt: 1784250000000,
              activeAt: 1784250060000,
              endAt: null
            }
          ],
          gmtUpdate: '2026-07-17 10:20:30'
        }
      ],
      totalElements: 1,
      totalPages: 1,
      number: 0,
      size: 8
    });
    expect(
      parseAlertGroupPage(
        pageResponse([
          {
            ...group,
            status: 'pending',
            groupLabels: null,
            commonLabels: null,
            commonAnnotations: null,
            alertFingerprints: null,
            alerts: [],
            gmtUpdate: null
          }
        ]),
        firstPageQuery
      ).content[0]
    ).toMatchObject({
      status: 'pending',
      groupLabels: null,
      commonLabels: null,
      commonAnnotations: null,
      alertFingerprints: null,
      alerts: [],
      gmtUpdate: null
    });
  });

  it('drops legacy null label entries without hiding the remaining alert page', () => {
    const legacyGroup = {
      ...group,
      groupLabels: { ...group.groupLabels, collectorVersion: null },
      commonLabels: { ...group.commonLabels, collectorVersion: null },
      commonAnnotations: { summary: 'Visible annotation', collectorVersion: null },
      alerts: group.alerts.map(alert => ({
        ...alert,
        labels: { ...alert.labels, collectorVersion: null },
        annotations: { ...alert.annotations, collectorVersion: null }
      }))
    };

    expect(parseAlertGroupPage(pageResponse([legacyGroup]), firstPageQuery).content[0]).toMatchObject({
      groupLabels: { alertname: 'HighLatency' },
      commonLabels: { severity: 'critical', 'service.name': 'checkout' },
      commonAnnotations: { summary: 'Visible annotation' },
      alerts: [
        {
          labels: { alertname: 'HighLatency', instance: 'checkout-1' },
          annotations: { summary: 'Checkout latency exceeded the threshold.' }
        }
      ]
    });
  });

  it('accepts the acknowledged group and child evidence produced by the status endpoint', () => {
    const acknowledged = {
      ...group,
      status: 'acknowledged',
      alerts: group.alerts.map(alert => ({ ...alert, status: 'acknowledged' }))
    };

    expect(parseAlertGroupPage(pageResponse([acknowledged]), firstPageQuery).content[0]).toMatchObject({
      status: 'acknowledged',
      alerts: [{ status: 'acknowledged' }]
    });
  });

  it('keeps provider-specific severity labels as inspectable evidence', () => {
    const providerAlert = {
      ...group,
      commonLabels: { ...group.commonLabels, severity: 'error', source: 'zabbix' },
      alerts: group.alerts.map(alert => ({
        ...alert,
        labels: { ...alert.labels, severity: 'error', source: 'zabbix' }
      }))
    };

    expect(parseAlertGroupPage(pageResponse([providerAlert]), firstPageQuery).content[0]).toMatchObject({
      commonLabels: { severity: 'error', source: 'zabbix' },
      alerts: [{ labels: { severity: 'error', source: 'zabbix' } }]
    });
  });

  it('keeps a canonical empty page distinct from malformed page evidence', () => {
    expect(parseAlertGroupPage(pageResponse([]), firstPageQuery)).toEqual({
      content: [],
      totalElements: 0,
      totalPages: 0,
      number: 0,
      size: 8
    });
    expect(() => parseAlertGroupPage(null, firstPageQuery)).toThrow(AlertContractError);
  });

  it.each([
    ['zero id', { ...group, id: 0 }],
    ['unsupported status', { ...group, status: 'unknown' }],
    ['non-string severity', { ...group, commonLabels: { severity: 7 } }],
    ['unsupported child status', { ...group, alerts: [{ ...group.alerts[0], status: 'pending' }] }],
    ['negative child trigger count', { ...group, alerts: [{ ...group.alerts[0], triggerTimes: -1 }] }],
    ['unsafe child timestamp', { ...group, alerts: [{ ...group.alerts[0], activeAt: Number.MAX_SAFE_INTEGER + 1 }] }],
    ['unrenderable child timestamp', { ...group, alerts: [{ ...group.alerts[0], activeAt: 8_640_000_000_000_001 }] }],
    ['offset date-time', { ...group, gmtUpdate: '2026-07-17T10:20:30Z' }],
    ['invalid Java local date-time', { ...group, gmtUpdate: '2026-02-30 10:20:30' }]
  ])('rejects malformed row %s', (_label, row) => {
    expect(() => parseAlertGroupPage(pageResponse([row]), firstPageQuery)).toThrow(AlertContractError);
  });

  it('validates request identity, final-page capacity, and unique ids', () => {
    const overflowQuery = { ...firstPageQuery, pageIndex: 2 };
    expect(parseAlertGroupPage(pageResponse([], { totalElements: 9, pageIndex: 2 }), overflowQuery)).toMatchObject({
      content: [],
      totalElements: 9,
      number: 2
    });
    expect(() => parseAlertGroupPage(pageResponse([group], { totalElements: 9, pageIndex: 2 }), overflowQuery)).toThrow(
      AlertContractError
    );
    expect(() => parseAlertGroupPage(pageResponse([group, group]), firstPageQuery)).toThrow(AlertContractError);
    expect(() =>
      parseAlertGroupPage(pageResponse([{ ...group, alerts: [group.alerts[0], group.alerts[0]] }]), firstPageQuery)
    ).toThrow(AlertContractError);
    expect(() => parseAlertGroupPage(pageResponse([group], { pageIndex: 1 }), firstPageQuery)).toThrow(
      AlertContractError
    );
  });

  it.each([
    [
      'a short non-last page',
      {
        ...pageResponse(
          Array.from({ length: 7 }, (_, index) => ({ ...group, id: index + 1 })),
          {
            totalElements: 9
          }
        )
      },
      firstPageQuery
    ],
    [
      'a short last page',
      pageResponse([group], { totalElements: 10, pageIndex: 1 }),
      { ...firstPageQuery, pageIndex: 1 }
    ]
  ])('rejects %s under an authoritative backend total', (_name, page, query) => {
    expect(() => parseAlertGroupPage(page, query)).toThrow(AlertContractError);
  });

  it.each([
    ['status', { ...firstPageQuery, status: 'resolved' as const }],
    ['service name', { ...firstPageQuery, serviceName: 'payments' }],
    ['service namespace', { ...firstPageQuery, serviceNamespace: 'payments' }],
    ['environment', { ...firstPageQuery, environment: 'prod' }]
  ])('rejects a row outside the requested %s scope', (_name, query) => {
    expect(() => parseAlertGroupPage(pageResponse([group]), query)).toThrow(AlertContractError);
  });

  it('accepts scoped groups from a Prometheus metric', () => {
    const row = {
      ...group,
      commonLabels: { service_name: 'checkout', service_namespace: 'shop', deployment_environment_name: 'prod' }
    };
    const query = { ...firstPageQuery, serviceName: 'checkout', serviceNamespace: 'shop', environment: 'prod' };
    expect(parseAlertGroupPage(pageResponse([row]), query).content).toHaveLength(1);
  });

  it.each(['prod', 'stage'])('rejects conflicting deployment labels on a group filtered to %s', environment => {
    const row = {
      ...group,
      commonLabels: { 'deployment.environment.name': 'prod' },
      groupLabels: { deployment_environment_name: 'stage' }
    };
    expect(() => parseAlertGroupPage(pageResponse([row]), { ...firstPageQuery, environment })).toThrow(
      AlertContractError
    );
  });

  it('accepts rows whose backend-compatible labels satisfy the complete requested scope', () => {
    const scopedGroup = {
      ...group,
      groupLabels: {
        service: 'checkout',
        service_namespace: 'payments',
        'deployment.environment': 'prod'
      }
    };
    const query = {
      ...firstPageQuery,
      status: 'firing' as const,
      serviceName: 'checkout',
      serviceNamespace: 'payments',
      environment: 'prod'
    };

    expect(parseAlertGroupPage(pageResponse([scopedGroup]), query).content).toHaveLength(1);
  });
});
