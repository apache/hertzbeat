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

import { Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { EndpointChartScope } from '@/shared/navigation/endpoint-chart';
import type { ExactTimeWindow } from '@/shared/query-context';
import { EndpointLatencyEvidence } from '../components/endpoint-latency-evidence';
import { RequestTimeEvidence } from '../components/request-time-panel';
import { useEndpointLatency } from '../controller/use-endpoint-latency';
import { useRequestTime } from '../controller/use-request-time';

export function EmbeddedEndpointChart({
  scope,
  window,
  timeZone,
  revision
}: {
  scope: EndpointChartScope;
  window: ExactTimeWindow;
  timeZone: string;
  revision: number;
}) {
  const { t } = useTranslation();
  const params = new URLSearchParams({
    serviceName: scope.serviceName,
    endpointResource: scope.resource,
    start: String(window.from),
    end: String(window.to)
  });
  if (scope.serviceNamespace) params.set('serviceNamespace', scope.serviceNamespace);
  if (scope.environment) params.set('environment', scope.environment);
  const latency = useEndpointLatency(scope.view.kind === 'latency' ? params.toString() : undefined, revision);
  const timing = useRequestTime(scope.view.kind === 'request-time' ? params.toString() : undefined, revision);
  return (
    <>
      <Typography.Paragraph ellipsis={{ rows: 1, expandable: true }}>
        {[
          scope.serviceName,
          scope.serviceNamespace,
          scope.environment,
          scope.resource || t('services.unnamedOperation')
        ]
          .filter(Boolean)
          .join(' · ')}
      </Typography.Paragraph>
      {scope.view.kind === 'latency' ? (
        <EndpointLatencyEvidence data={latency} />
      ) : (
        <RequestTimeEvidence
          result={timing}
          window={window}
          timeZone={timeZone}
          mode={scope.view.mode}
          group={scope.view.group}
        />
      )}
    </>
  );
}
