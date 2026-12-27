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

import { useTranslation } from 'react-i18next';
import { useServiceMapTrend } from '../controller/use-service-map-trend';
import type { ServiceTrendScope } from '../model/service-trend';
import { BucketChart } from '../components/service-map-trend';
import { DependencyResourcesPanel } from './service-map-dependency-resources';

export function ServiceMapTrendPanel(scope: ServiceTrendScope) {
  const result = useServiceMapTrend(scope);
  return (
    <>
      {scope.target && (
        <DependencyResourcesPanel
          scope={scope}
          target={scope.target}
          charts={<TrendCharts scope={scope} result={result} wide />}
        />
      )}
      <TrendCharts scope={scope} result={result} />
    </>
  );
}

function TrendCharts({
  scope,
  result,
  wide = false
}: {
  scope: ServiceTrendScope;
  result: ReturnType<typeof useServiceMapTrend>;
  wide?: boolean;
}) {
  const { t } = useTranslation();
  const { data, failure, pending } = result;
  if (failure || !data?.length) {
    const status = failure
      ? 'topology.evidence.' + failure
      : pending
        ? 'topology.evidence.loading'
        : 'serviceMap.noSamples';
    return <p role="status">{t(status)}</p>;
  }
  const measures = wide ? (['requests', 'latency', 'errors'] as const) : (['volume', 'latency'] as const);
  return measures.map(measure => (
    <BucketChart key={measure} measure={measure} buckets={data} window={scope.window} zone={scope.zone} wide={wide} />
  ));
}
