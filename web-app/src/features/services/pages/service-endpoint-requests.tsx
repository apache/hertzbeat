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

import { EndpointRequestDetails } from '../components/endpoint-request-details';
import { EndpointFlowDisclosure } from './service-endpoint-flow';
import { EndpointChartDashboardLink } from '../components/endpoint-chart-dashboard-link';
import type { EndpointChartView } from '@/shared/navigation/endpoint-chart';
import { useEndpointDependencies, useEndpointRequests } from '../controller/use-endpoint-requests';
import { endpointSampleParams } from '../model/service-provider-scope';
import type { EndpointRequestsProps } from '../model/services-model';
import { ServiceEndpointLatency } from './service-endpoint-latency';
import { ServiceRequestTime } from './service-request-time';

export function ServiceEndpointRequests(props: EndpointRequestsProps) {
  const { state, selection, revision } = props;
  const params = endpointSampleParams(state, selection);
  const flowScope = params?.toString();
  const dependencies = useEndpointDependencies(dependencyScope(flowScope, selection), revision);
  params?.set('page', String(selection.direction ? 0 : selection.page));
  params?.set('errorsOnly', String(!selection.direction && selection.errorsOnly));
  const requests = useEndpointRequests(params?.toString(), revision);
  const dashboardLink = (view: EndpointChartView) =>
    state.canExportCharts && requests.kind === 'ready' && requests.data.observed ? (
      <EndpointChartDashboardLink query={state.query} resource={requests.data.resource} view={view} />
    ) : undefined;
  return (
    <EndpointRequestDetails
      {...props}
      requests={requests}
      dependencies={dependencies}
      dependencyMap={
        flowScope && (
          <EndpointFlowDisclosure key={flowScope} scope={flowScope} revision={revision} query={state.query} />
        )
      }
      requestTime={
        <ServiceRequestTime state={state} sample={selection} revision={revision} dashboardLink={dashboardLink} />
      }
    >
      <ServiceEndpointLatency
        state={state}
        sample={selection}
        revision={revision}
        action={dashboardLink({ kind: 'latency' })}
      />
    </EndpointRequestDetails>
  );
}

function dependencyScope(scope: string | undefined, selection: EndpointRequestsProps['selection']) {
  if (!scope || !selection.direction) return;
  const params = new URLSearchParams(scope);
  params.set('direction', selection.direction);
  params.set('page', String(selection.page));
  return params.toString();
}
