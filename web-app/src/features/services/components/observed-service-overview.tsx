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

import { Descriptions, Flex } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { readServiceMapHandoffPath, serviceCallSource, serviceMapPath } from '@/features/topology/navigation';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceObservationRow } from '../model/service-observation';
import { ServiceHealthStatus } from '@/shared/service-catalog/service-health-status';
import { buildServiceSignalPath } from '../model/services-navigation';
import { performanceValue } from './service-performance-columns';

type Props = { row: ServiceObservationRow; query: ServicesQuery };

function mapTarget({ row, query }: Props) {
  const window = servicesExactWindow(query);
  const { identity, nodeId, signals } = row;
  if (!identity || !window || !signals?.includes('traces') || !nodeId) return;
  try {
    const path = serviceMapPath({
      sourceKind: serviceCallSource,
      depth: 2,
      window,
      timeZone: query.timeZone ?? 'UTC',
      centerService: identity.serviceName,
      centerNamespace: identity.serviceNamespace ?? '',
      centerNodeId: nodeId,
      ...(identity.deploymentEnvironment && { environment: identity.deploymentEnvironment })
    });
    return readServiceMapHandoffPath(path) ? path : undefined;
  } catch {
    // Invalid map selections must not hide independently readable deployment data.
    return undefined;
  }
}

const signalLabels = {
  traces: 'services.openTraces',
  logs: 'services.openLogs',
  metrics: 'services.openMetrics'
} as const;

export function ObservedServiceOverview({ row, query }: Props) {
  const { t } = useTranslation();
  const { identity, summary, signals } = row;
  if (!identity || !servicesExactWindow(query)) return null;
  const map = mapTarget({ row, query });
  return (
    <Flex component="section" vertical gap="small" aria-label={t('services.overview')}>
      <Descriptions size="small" column={{ xs: 1, sm: 2, xl: 4 }}>
        <Descriptions.Item label={t('services.service')}>{identity.serviceName}</Descriptions.Item>
        <Descriptions.Item label={t('services.namespace')}>{identity.serviceNamespace ?? '—'}</Descriptions.Item>
        <Descriptions.Item span="filled" label={t('services.environment')}>
          {identity.deploymentEnvironment ?? '—'}
        </Descriptions.Item>
      </Descriptions>
      {summary && (
        <Descriptions size="small" column={{ xs: 1, sm: 2, xl: 4 }}>
          <Descriptions.Item label={t('services.requests')}>
            {performanceValue(summary.requestCount, t)}
          </Descriptions.Item>
          <Descriptions.Item label={t('services.errorRequests')}>
            {performanceValue(summary.errorCount, t)}
          </Descriptions.Item>
          <Descriptions.Item label={t('services.errorRate')}>
            {performanceValue(summary.errorRate * 100, t, '%')}
          </Descriptions.Item>
          <Descriptions.Item label={t('services.latencyP95')}>
            {performanceValue(summary.latencyP95Ms, t, ' ms')}
          </Descriptions.Item>
        </Descriptions>
      )}
      <Flex wrap gap="middle" align="center">
        <ServiceHealthStatus evidence={row.profile} timeZone={query.timeZone} />
        {signals?.map(signal => (
          <Link key={signal} to={buildServiceSignalPath(query, signal)}>
            {t(signalLabels[signal])}
          </Link>
        ))}
        {map && <Link to={map}>{t('topology.detail.viewCalls')}</Link>}
      </Flex>
    </Flex>
  );
}
