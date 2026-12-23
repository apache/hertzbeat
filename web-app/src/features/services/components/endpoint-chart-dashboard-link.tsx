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

import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { EndpointChartView } from '@/shared/navigation/endpoint-chart';
import { buildServicesPath, servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { signalDashboardPath } from '@/shared/navigation/signal-dashboard-paths';

export function EndpointChartDashboardLink({
  query,
  resource,
  view
}: {
  query: ServicesQuery;
  resource: string | null;
  view: EndpointChartView;
}) {
  const { t } = useTranslation();
  const timeWindow = servicesExactWindow(query);
  if (!timeWindow || !query.observed || !query.serviceName || !query.endpointSelection) return null;
  const metric = t(view.kind === 'latency' ? 'services.endpointLatency.title' : 'services.requestTime.' + view.mode);
  const label = [resource || t('services.unnamedOperation'), metric].join(' · ');
  const title = label.length <= 255 && !label.includes('${') && !label.includes('$__') ? label : metric;
  return (
    <Link
      to={signalDashboardPath}
      state={{
        dashboardPanelHandoff: {
          version: 1,
          endpointChart: { title, resource: resource ?? '', view },
          timeWindow,
          returnTo: buildServicesPath({ ...query, timeZone: query.timeZone ?? 'UTC' })
        }
      }}
    >
      {t('signalDashboard.addFromExplore')}
    </Link>
  );
}
